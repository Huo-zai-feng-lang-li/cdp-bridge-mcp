import json, threading, time, uuid, socket, requests, sys
from typing import Dict, Any, Optional, List
from simple_websocket_server import WebSocketServer, WebSocket
import bottle
from bottle import request

def log(*args, **kwargs):
    print(*args, file=sys.stderr, flush=True, **kwargs)

def _tlog(_token, *args, **kwargs):
    log(*args, **kwargs)


def _is_listening(host: str, port: int, timeout: float = 0.5) -> bool:
    """True when something already accepts connections on host:port."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        probe.settimeout(timeout)
        return probe.connect_ex((host, port)) == 0
    finally:
        probe.close()

class Session:
    def __init__(self, session_id, info, client=None):
        self.id = session_id
        self.info = info
        self.connect_at = time.time()
        self.disconnect_at = None
        self.type = info.get('type', 'ext_ws')
        self.ws_client = client if self.type == 'ext_ws' else None
        self.http_queue = client if self.type == 'http' else None
    @property
    def url(self): return self.info.get('url', '')
    def is_active(self):
        if self.type == 'http' and self.disconnect_at is None and time.time() - self.connect_at > 60:
            self.mark_disconnected()
        return self.disconnect_at is None
    def reconnect(self, client, info):
        self.info = info
        self.type = info.get('type', 'ext_ws')
        if self.type == 'ext_ws':
            self.ws_client = client
            self.http_queue = None
        elif self.type == 'http':
            self.http_queue = client
            self.ws_client = None
        self.connect_at = time.time()
        self.disconnect_at = None
    def mark_disconnected(self):
        if self.disconnect_at is None:
            log("Tab disconnected")
            self.disconnect_at = time.time()


class _Pending:
    def __init__(self, session, deadline):
        self.session = session
        self.client = session.ws_client
        self.http_queue = session.http_queue
        self.deadline = deadline
        self.done = threading.Event()
        self.disconnected = False

    def send(self, ctx, mid, code, hud_wait=None, hud_silent=False):
        if time.monotonic() >= self.deadline:
            return
        payload = {"id": mid, "code": code}
        if hud_silent is True:
            payload["hudSilent"] = True
        if self.http_queue is None:
            payload["tabId"] = int(self.session.id)
            if hud_wait is not None:
                payload["hudWait"] = hud_wait
            self.client.send_message(json.dumps(payload))
        else:
            self.http_queue[mid] = json.dumps(payload)
            ctx._changed.notify_all()


class UserContext:
    """Per-token isolated state: sessions, results, acks."""
    def __init__(self, token: str):
        self.token = token
        self.sessions: Dict[str, Session] = {}
        self.results: Dict[str, Any] = {}
        self.acks: Dict[str, bool] = {}
        self.default_session_id: Optional[str] = None
        self._lock = threading.RLock()
        self._changed = threading.Condition(self._lock)
        self._pending: Dict[str, _Pending] = {}
        self.latest_session_id: Optional[str] = None
        self.created_at: float = time.time()
        self.last_active: float = time.time()

    def receive(self, data, client=None):
        mid = data.get("id")
        with self._lock:
            pending = self._pending.get(mid)
            if not pending or pending.client is not client or pending.done.is_set():
                return
            if time.monotonic() >= pending.deadline:
                return
            kind = data.get("type")
            if kind == "ack":
                self.acks[mid] = True
            elif kind in ("result", "error"):
                self.results[mid] = {"success": kind == "result", "data": data.get(kind),
                                     "newTabs": data.get("newTabs", [])}
                pending.done.set()

    def disconnect(self, client, session=None):
        # Tab removal alone can precede a valid reply from the same socket.
        with self._lock:
            for pending in self._pending.values():
                if pending.client is client and (session is None or pending.session is session):
                    if not pending.done.is_set():
                        pending.disconnected = True
                        pending.done.set()

    def clean_sessions(self):
        with self._lock:
            now = time.time()
            for sid, session in list(self.sessions.items()):
                if not session.is_active() and now - session.disconnect_at > 600:
                    del self.sessions[sid]

    def get_all_active_sessions(self):
        with self._lock:
            return [{**session.info, 'id': session.id} for session in self.sessions.values()
                    if session.is_active()]


class TokenManager:
    """Manages token -> UserContext mapping."""
    def __init__(self, allowed_tokens: Optional[List[str]] = None):
        self.contexts: Dict[str, UserContext] = {}
        self._lock = threading.Lock()
        self.allowed_tokens = set(allowed_tokens) if allowed_tokens else None

    def validate(self, token: str) -> bool:
        if self.allowed_tokens is None:
            return True
        return token in self.allowed_tokens

    def get_context(self, token: str) -> UserContext:
        with self._lock:
            if token not in self.contexts:
                self.contexts[token] = UserContext(token)
            ctx = self.contexts[token]
            ctx.last_active = time.time()
            return ctx

    def cleanup_expired(self, max_idle: float = 3600):
        with self._lock:
            expired = [t for t, ctx in self.contexts.items()
                       if time.time() - ctx.last_active > max_idle and t != '__default__']
            for t in expired:
                log("[TokenManager] Cleaning expired context")
                del self.contexts[t]


class TMWebDriver:
    def __init__(self, host: str = '127.0.0.1', port: int = 18765, multi_user: bool = False, allowed_tokens: Optional[List[str]] = None):
        self.host, self.port = host, port
        self.multi_user = multi_user

        if multi_user:
            self.token_manager = TokenManager(allowed_tokens=allowed_tokens)
        else:
            self._default_ctx = UserContext("__default__")

        self._promotion_lock = threading.Lock()
        self.is_remote = _is_listening(host, port + 1)
        if self.is_remote:
            self.remote = f'http://{self.host}:{self.port+1}/link'
            log("Remote mode: proxying the existing cdp_bridge master")
        elif _is_listening(host, port):
            raise RuntimeError(f"Another process already owns the WebSocket port {port}.")
        else:
            self._start_local()

    def _start_local(self):
        # Claim the HTTP port synchronously before the reusable WS port.
        http = self.start_http_server()
        try:
            self.start_ws_server()
        except Exception:
            http.shutdown()
            http.server_close()
            raise
        self.is_remote = False

    def _recover_master(self):
        with self._promotion_lock:
            if not self.is_remote or _is_listening(self.host, self.port + 1):
                return
            if not _is_listening(self.host, self.port):
                self._start_local()

    def get_context(self, token: Optional[str] = None) -> UserContext:
        if not self.multi_user:
            return self._default_ctx
        if not token:
            return self.token_manager.get_context("__default__")
        if not self.token_manager.validate(token):
            raise ValueError("Token rejected")
        return self.token_manager.get_context(token)

    # Backward-compatible properties that delegate to default context
    @property
    def sessions(self):
        return self._default_ctx.sessions if not self.multi_user else {}
    @property
    def results(self):
        return self._default_ctx.results if not self.multi_user else {}
    @property
    def acks(self):
        return self._default_ctx.acks if not self.multi_user else {}
    @property
    def default_session_id(self):
        return self._default_ctx.default_session_id if not self.multi_user else None
    @default_session_id.setter
    def default_session_id(self, value):
        if not self.multi_user:
            self._default_ctx.default_session_id = value
    @property
    def latest_session_id(self):
        return self._default_ctx.latest_session_id if not self.multi_user else None
    @latest_session_id.setter
    def latest_session_id(self, value):
        if not self.multi_user:
            self._default_ctx.latest_session_id = value

    def _poll(self, ctx, data):
        session_id = str(data["sessionId"])
        info = {"url": data.get("url"), "title": data.get("title", ""), "type": "http"}
        with ctx._changed:
            ctx.clean_sessions()
            session = ctx.sessions.get(session_id)
            if not session:
                session = ctx.sessions[session_id] = Session(session_id, info, {})
            elif session.type == "http":
                session.reconnect(session.http_queue, info)
            elif session.is_active():
                return json.dumps({"id": "", "ret": "use ws"})
            else:
                ctx.disconnect(session.ws_client, session)
                session.reconnect({}, info)
            ctx._changed.notify_all()
            return self._next_http_command(ctx, session)

    @staticmethod
    def _next_http_command(ctx, session):
        messages = session.http_queue
        deadline = time.monotonic() + 5
        while session.http_queue is messages:
            ctx._changed.wait_for(lambda: messages or session.http_queue is not messages,
                                  deadline - time.monotonic())
            if not messages or session.http_queue is not messages:
                break
            mid = next(iter(messages))
            payload = messages.pop(mid)
            pending = ctx._pending.get(mid)
            if pending and not pending.done.is_set() and time.monotonic() < pending.deadline:
                ctx.acks[mid] = True
                return payload
        return json.dumps({"id": "", "ret": "next long-poll"})

    def start_http_server(self):
        self.app = app = bottle.Bottle()

        @app.route("/blank", method=["GET"])
        def blank_page():
            from bottle import response
            response.content_type = "text/html; charset=utf-8"
            response.headers["Cache-Control"] = "no-store"
            response.headers["X-Content-Type-Options"] = "nosniff"
            return "<!doctype html><html><head><meta charset=\"utf-8\"><title>CDP Bridge Blank</title></head><body></body></html>"
        @app.route("/api/longpoll", method=["GET", "POST"])
        def long_poll():
            data = request.json
            ctx = self.get_context(data.get("token") if self.multi_user else None)
            return self._poll(ctx, data)

        @app.route("/api/result", method=["GET", "POST"])
        def result():
            data = request.json
            ctx = self.get_context(data.get("token") if self.multi_user else None)
            ctx.receive(data)
            return "ok"

        @app.route('/link', method=['GET','POST'])
        def link():
            with self._promotion_lock:
                if self.is_remote:
                    raise ConnectionError("Bridge startup failed")
            data = request.json
            token = data.get('token') if self.multi_user else None
            if data.get('cmd') == 'get_all_sessions': return json.dumps({'r': self.get_all_sessions(token=token)}, ensure_ascii=False)
            if data.get('cmd') == 'find_session':
                url_pattern = data.get('url_pattern', '')
                return json.dumps({'r': self.find_session(url_pattern, token=token)}, ensure_ascii=False)
            if data.get('cmd') == 'execute_js':
                session_id = data.get('sessionId')
                code = data.get('code')
                timeout = float(data.get('timeout', 10.0))
                try:
                    result = self.execute_js(code, timeout=timeout, session_id=session_id, token=token,
                                             hud_wait=data.get("hudWait"), hud_silent=data.get("hudSilent") is True)
                    return json.dumps({'r': result}, ensure_ascii=False)
                except Exception as e:
                    return json.dumps({'r': {'error': str(e)}}, ensure_ascii=False)
            return 'ok'
        from wsgiref.simple_server import make_server, WSGIServer, WSGIRequestHandler
        from socketserver import ThreadingMixIn

        class _T(ThreadingMixIn, WSGIServer):
            # The default backlog (5) can overflow on concurrent /link calls.
            request_queue_size = 64
            daemon_threads = True
            allow_reuse_address = sys.platform != "win32"

        class _H(WSGIRequestHandler):
            def log_request(self, *a): pass

        http = make_server(self.host, self.port + 1, app, server_class=_T, handler_class=_H)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        return http

    def clean_sessions(self, token=None):
        ctx = self.get_context(token)
        ctx.clean_sessions()

    def start_ws_server(self) -> None:
        driver = self
        class JSExecutor(WebSocket):
            def handle(self) -> None:
                try:
                    data = json.loads(self.data)
                    if data.get("type") in ("ext_ready", "tabs_update"):
                        previous = getattr(self, "_token", "__default__")
                        token = data.get("token", previous) if driver.multi_user else "__default__"
                        ctx = driver.get_context(token)
                        if hasattr(self, "_token") and previous != token:
                            driver._unregister_client(self)
                        self._token = token
                        driver._update_tabs(ctx, self, data)
                    elif data.get("type") in ("ack", "result", "error"):
                        ctx = driver.get_context(getattr(self, "_token", "__default__"))
                        ctx.receive(data, self)
                except Exception as e:
                    log("Error handling WebSocket message:", type(e).__name__)
            def connected(self): log("New WebSocket connection")
            def handle_close(self):
                driver._unregister_client(self)

        # send_message queues frames; cap the idle loop delay without busy polling.
        self.server = WebSocketServer(self.host, self.port, JSExecutor, select_interval=0.02)
        server_thread = threading.Thread(target=self.server.serve_forever)
        server_thread.daemon = True
        server_thread.start()
        log(f"WebSocket server running on ws://{self.host}:{self.port}")

    def _update_tabs(self, ctx, client, data):
        tabs = {str(tab["id"]): tab for tab in data.get("tabs", [])}
        with ctx._changed:
            for sid, session in ctx.sessions.items():
                if session.ws_client is client and sid not in tabs:
                    session.mark_disconnected()
            for sid, tab in tabs.items():
                info = {"url": tab.get("url"), "title": tab.get("title", ""),
                        "connected_at": time.time(), "type": "ext_ws"}
                session = ctx.sessions.get(sid)
                if session and session.is_active():
                    if session.ws_client is client:
                        session.info = info
                        continue
                    if data["type"] != "ext_ready":
                        continue
                self._register_client(sid, client, info, token=ctx.token)
            ctx.clean_sessions()

    def _register_client(self, session_id: str, client: WebSocket, session_info, token: Optional[str] = None) -> None:
        ctx = self.get_context(token)
        with ctx._changed:
            session = ctx.sessions.get(session_id)
            if session:
                if session.ws_client is not client:
                    ctx.disconnect(session.ws_client, session)
                session.reconnect(client, session_info)
            else:
                ctx.sessions[session_id] = Session(session_id, session_info, client)
            ctx.latest_session_id = session_id
            if ctx.default_session_id is None:
                ctx.default_session_id = session_id
            ctx._changed.notify_all()

    def _unregister_client(self, client: WebSocket) -> None:
        if self.multi_user:
            with self.token_manager._lock:
                contexts = list(self.token_manager.contexts.values())
        else:
            contexts = [self._default_ctx]
        for ctx in contexts:
            with ctx._lock:
                for session in ctx.sessions.values():
                    if session.ws_client is client:
                        session.mark_disconnected()
                        session.ws_client = None
                ctx.disconnect(client)

    @staticmethod
    def _select_session(ctx, session_id, deadline):
        target = ctx.default_session_id if session_id is None else str(session_id)

        def active():
            session = ctx.sessions.get(target)
            if session and session.is_active():
                return session
            if session_id is None:
                return next((s for s in ctx.sessions.values() if s.is_active()), None)

        session = ctx._changed.wait_for(active, min(3, deadline - time.monotonic()))
        if not session:
            raise ValueError(f"会话ID {target} 未连接")
        if session.type not in ("http", "ext_ws"):
            raise ValueError(f"Unsupported session type: {session.type}")
        return session

    def execute_js(self, code, timeout=15, session_id=None, token=None, *, hud_wait=None, hud_silent=False) -> Any:
        ctx = self.get_context(token)
        if not 0 < timeout <= threading.TIMEOUT_MAX:
            raise ValueError("timeout must be positive and within the supported wait range")
        if self.is_remote:
            target = ctx.default_session_id if session_id is None else session_id
            cmd = {"cmd": "execute_js", "sessionId": target, "code": code, "timeout": str(timeout)}
            if token: cmd["token"] = token
            if hud_wait is not None:
                cmd["hudWait"] = hud_wait
            if hud_silent is True:
                cmd["hudSilent"] = True
            response = self._remote_cmd(cmd)["r"]
            if "error" in response: raise Exception(response["error"])
            return response

        deadline = time.monotonic() + timeout
        mid = str(uuid.uuid4())
        try:
            with ctx._changed:
                session = self._select_session(ctx, session_id, deadline)
                pending = ctx._pending[mid] = _Pending(session, deadline)
                pending.send(ctx, mid, code, hud_wait, hud_silent)

            pending.done.wait(deadline - time.monotonic())
            with ctx._lock:
                if pending.disconnected:
                    raise ConnectionError("Browser connection lost; command was not retried")
                result = ctx.results.get(mid)
                if result is None:
                    return self._timeout(pending, mid in ctx.acks, timeout)
        finally:
            with ctx._lock:
                pending = ctx._pending.pop(mid, None)
                if pending and pending.http_queue is not None:
                    pending.http_queue.pop(mid, None)
                ctx.acks.pop(mid, None)
                ctx.results.pop(mid, None)

        if not result["success"]:
            raise Exception(result["data"])
        response = {"data": result["data"], "session_id": session.id}
        if result["newTabs"]:
            response["newTabs"] = [{k: v for k, v in tab.items() if k != "ts"}
                                   for tab in result["newTabs"]]
        return response

    @staticmethod
    def _timeout(pending, acked, timeout):
        sid = pending.session.id
        if pending.http_queue is not None:
            detail = "delivered but no result" if acked else "script not polled"
            message = f"Session {sid} no response in {timeout}s ({detail})"
        elif not pending.session.is_active():
            return {"result": f"Session {sid} closed.", "closed": 1}
        else:
            detail = "ACK received, script may still be running" if acked else "no ACK, script may not have been delivered"
            message = f"No response data in {timeout}s ({detail})"
        return {"result": message, "timed_out": True}

    def _remote_cmd(self, cmd):
        try:
            with requests.Session() as session:
                session.trust_env = False
                budget = float(cmd.get("timeout", 25)) + 5
                resp = session.post(self.remote, json=cmd, timeout=(3, budget), allow_redirects=False)
                resp.raise_for_status()
                if resp.is_redirect or not resp.text.strip():
                    raise RuntimeError("TMWebDriver master returned no usable response")
                try:
                    data = resp.json()
                except ValueError:
                    raise RuntimeError("TMWebDriver master returned a non-JSON response") from None
                if not isinstance(data, dict) or "r" not in data:
                    raise RuntimeError("TMWebDriver master returned an invalid response")
                return data
        except (ConnectionError, requests.exceptions.ConnectionError) as exc:
            # A lost reply does not prove the master exited. Never replay a write.
            cause = exc
            while cause is not None:
                if isinstance(cause, ConnectionRefusedError):
                    self._recover_master()
                    break
                cause = cause.__cause__ or cause.__context__
            raise ConnectionError("TMWebDriver master unavailable; command was not retried") from None

    def get_all_sessions(self, token=None):
        if self.is_remote:
            cmd = {"cmd": "get_all_sessions"}
            if token: cmd["token"] = token
            try:
                return self._remote_cmd(cmd)["r"]
            except ConnectionError:
                if self.is_remote:
                    raise
        ctx = self.get_context(token)
        return ctx.get_all_active_sessions()

    def get_session_dict(self, token=None):
        return {session['id']: session['url'] for session in self.get_all_sessions(token=token)}

    def find_session(self, url_pattern: str, token=None):
        ctx = self.get_context(token)
        with ctx._lock:
            if url_pattern == "":
                session = ctx.sessions.get(ctx.latest_session_id)
                return [(session.id, session.info.copy())] if session and session.is_active() else []
            return [(s.id, s.info.copy()) for s in ctx.sessions.values()
                    if s.is_active() and url_pattern in (s.url or "")]

    def set_session(self, url_pattern: str, token=None) -> bool:
        ctx = self.get_context(token)
        if self.is_remote:
            cmd = {"cmd": "find_session", "url_pattern": url_pattern}
            if token: cmd["token"] = token
            matched = self._remote_cmd(cmd).get('r', [])
        else:
            matched = self.find_session(url_pattern, token=token)
        if not matched: return _tlog(token, "警告: 未找到匹配会话")
        if len(matched) > 1: _tlog(token, "警告: 找到多个匹配会话，选择第一个")
        ctx.default_session_id = matched[0][0]
        return ctx.default_session_id

    def jump(self, url, timeout=10, token=None, session_id=None):
        return self.execute_js(
            f"window.location.href = {json.dumps(url, ensure_ascii=False)}",
            timeout=timeout,
            token=token,
            session_id=session_id,
        )
    
if __name__ == "__main__":
    driver = TMWebDriver(host='127.0.0.1', port=18765)
