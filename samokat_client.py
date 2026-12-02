"""Official Samokat MCP: read-only OAuth PKCE; credentials live in memory only."""
import base64
import hashlib
import json
import secrets
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

CLIENT_ID = 'https://federegorov.github.io/korzina-check/samokat-client.json'
REDIRECT_URI = 'http://127.0.0.1:4318/oauth/samokat/callback'
ISSUER = 'https://auth.samokat.ru'
RESOURCE = 'https://ai.samokat.ru/mcp'
SCOPE = 'mcp.samokat.showcase:view'
READ_TOOLS = frozenset({
    'showcase_get_category', 'showcase_get_product', 'showcase_get_products',
    'showcase_resolve_showcase', 'showcase_search_products',
    'user_addresses', 'user_address_cities', 'user_search_addresses',
})


class ConnectionError(Exception):
    """Safe user-facing error, never containing OAuth codes or tokens."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request_json(url, payload=None, token=None, form=False, extra_headers=None):
    headers = {'Accept': 'application/json, text/event-stream', 'User-Agent': 'Korzina/1.1'}
    if extra_headers:
        headers.update(extra_headers)
    data = None
    if payload is not None:
        data = (urlencode(payload) if form else json.dumps(payload)).encode()
        headers['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
    if token:
        headers['Authorization'] = 'Bearer ' + token
    try:
        # Never forward a bearer token or authorization code through a redirect.
        with build_opener(NoRedirect).open(Request(url, data=data, headers=headers), timeout=20) as response:
            body = response.read(4 * 1024 * 1024 + 1)
            if len(body) > 4 * 1024 * 1024:
                raise ConnectionError('Ответ Самоката слишком большой.')
            if not body:
                return {}
            return json.loads(body)
    except HTTPError as error:
        if error.code == 401:
            raise ConnectionError('Самокат отклонил авторизацию. Подключите аккаунт повторно.') from None
        raise ConnectionError(f'Самокат вернул HTTP {error.code}.') from None
    except (URLError, OSError, ValueError):
        raise ConnectionError('Не удалось получить ответ Самоката. Проверьте соединение и повторите.') from None


def probe_client(url):
    """Detect the provider's explicit client rejection before asking for SMS."""
    try:
        response = build_opener(NoRedirect).open(Request(url, headers={'User-Agent': 'Korzina/1.1'}), timeout=20)
    except HTTPError as error:
        if error.code in (301, 302, 303, 307, 308):
            return  # The browser will continue the provider's normal login flow.
        response = error
    except (URLError, OSError):
        raise ConnectionError('Сервер входа Самоката недоступен. Повторите проверку позже.') from None
    with response:
        body = response.read(256 * 1024).decode('utf-8', 'replace')
        if 'Этого агента нельзя подключить' in body or 'Агент неизвестен Самокату' in body:
            raise ConnectionError('Самокат отклонил приложение «Корзина»: агент неизвестен или описание некорректно. Вход и загрузка цен пока недоступны. Контакт разработчиков Самоката: mcp@samokat.ru.')
        if response.code >= 400:
            raise ConnectionError(f'Сервер входа Самоката вернул HTTP {response.code}. Вход пока недоступен.')


class SamokatClient:
    def __init__(self):
        self.lock = threading.RLock()
        self.pending = {}
        self.tokens = None
        self.tools = {}
        self.protocol = '2025-03-26'
        self.last_error = ''

    def begin(self):
        # Verify the public client document is deployed before opening login.
        metadata = request_json(CLIENT_ID)
        if (metadata.get('client_id') != CLIENT_ID or
                REDIRECT_URI not in metadata.get('redirect_uris', [])):
            raise ConnectionError('Документ подключения ещё не опубликован. Вход пока недоступен.')
        auth = request_json(ISSUER + '/.well-known/oauth-authorization-server')
        if (auth.get('issuer') != ISSUER or
                auth.get('authorization_endpoint') != ISSUER + '/oauth2/authorize' or
                not auth.get('client_id_metadata_document_supported') or
                'S256' not in auth.get('code_challenge_methods_supported', [])):
            raise ConnectionError('Параметры авторизации Самоката изменились. Нужно проверить подключение.')
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
        with self.lock:
            self.pending = {k: v for k, v in self.pending.items() if v['until'] > time.time()}
            if len(self.pending) >= 8:
                self.pending.pop(next(iter(self.pending)))
            self.pending[state] = {'verifier': verifier, 'until': time.time() + 600}
            self.last_error = ''
        url = ISSUER + '/oauth2/authorize?' + urlencode({
            'response_type': 'code', 'client_id': CLIENT_ID, 'redirect_uri': REDIRECT_URI,
            'scope': SCOPE, 'resource': RESOURCE, 'state': state,
            'code_challenge': challenge, 'code_challenge_method': 'S256',
        })
        try:
            probe_client(url)
        except ConnectionError as error:
            with self.lock:
                self.pending.pop(state, None)
                self.last_error = str(error)
            raise
        return url

    def complete(self, query):
        state = query.get('state', [''])[0]
        with self.lock:
            pending = self.pending.pop(state, None)
        if not pending or pending['until'] < time.time():
            raise ConnectionError('Ссылка входа истекла или уже использована. Нажмите «Подключить Самокат» заново.')
        if query.get('error'):
            raise ConnectionError('Подключение отменено в Самокате. Доступ не предоставлен.')
        if query.get('iss', [''])[0] != ISSUER or not query.get('code', [''])[0]:
            raise ConnectionError('Не удалось подтвердить ответ сервера авторизации Самоката.')
        data = request_json(ISSUER + '/oauth2/token', {
            'grant_type': 'authorization_code', 'code': query['code'][0],
            'client_id': CLIENT_ID, 'redirect_uri': REDIRECT_URI,
            'code_verifier': pending['verifier'], 'resource': RESOURCE,
        }, form=True)
        self.save_tokens(data)
        self.discover_tools()

    def save_tokens(self, data):
        if not isinstance(data.get('access_token'), str) or data.get('token_type', '').lower() != 'bearer':
            raise ConnectionError('Самокат не выдал токен доступа.')
        if set(data.get('scope', SCOPE).split()) != {SCOPE}:
            raise ConnectionError('Самокат вернул другие права доступа. Подключение не сохранено.')
        with self.lock:
            self.tokens = {**data, 'expires_at': time.time() + max(0, float(data.get('expires_in', 300)))}

    def access_token(self):
        with self.lock:
            if not self.tokens:
                raise ConnectionError('Сначала подключите аккаунт Самоката.')
            if self.tokens['expires_at'] <= time.time() + 30:
                refresh = self.tokens.get('refresh_token')
                if not refresh:
                    raise ConnectionError('Время доступа истекло. Подключите Самокат повторно.')
                data = request_json(ISSUER + '/oauth2/token', {
                    'grant_type': 'refresh_token', 'refresh_token': refresh,
                    'client_id': CLIENT_ID, 'resource': RESOURCE,
                }, form=True)
                if 'refresh_token' not in data:
                    data['refresh_token'] = refresh
                self.save_tokens(data)
            return self.tokens['access_token']

    def rpc(self, method, params=None, notification=False):
        payload = {'jsonrpc': '2.0', 'method': method}
        if not notification:
            payload['id'] = secrets.token_hex(8)
        if params is not None:
            payload['params'] = params
        data = request_json(RESOURCE, payload, self.access_token(), extra_headers={'MCP-Protocol-Version': self.protocol})
        if data.get('error'):
            raise ConnectionError('Самокат отклонил запрос каталога. Требуется проверить параметры API.')
        return data.get('result', {})

    def discover_tools(self):
        result = self.rpc('initialize', {'protocolVersion': self.protocol, 'capabilities': {},
                                       'clientInfo': {'name': 'korzina-price-check', 'version': '1.1.0'}})
        if result.get('protocolVersion'):
            self.protocol = result['protocolVersion']
        self.rpc('notifications/initialized', notification=True)
        tools, cursor = {}, None
        for _ in range(10):
            page = self.rpc('tools/list', {'cursor': cursor} if cursor else {})
            for tool in page.get('tools', []):
                if tool.get('name') in READ_TOOLS:
                    tools[tool['name']] = tool
            cursor = page.get('nextCursor')
            if not cursor:
                break
        with self.lock:
            self.tools = tools

    def call_read_tool(self, name, arguments):
        if name not in READ_TOOLS or name not in self.tools:
            raise ConnectionError('Разрешены только подтверждённые операции чтения каталога.')
        return self.rpc('tools/call', {'name': name, 'arguments': arguments})

    def status(self):
        with self.lock:
            return {'connected': bool(self.tokens), 'toolsReady': bool(self.tools),
                    'scope': SCOPE, 'toolNames': sorted(self.tools), 'error': self.last_error,
                    'catalogLoaded': False}

    def disconnect(self):
        with self.lock:
            tokens, self.tokens, self.tools, self.pending = self.tokens, None, {}, {}
            self.last_error = ''
        revoked = True
        for token in ([tokens.get('refresh_token'), tokens.get('access_token')] if tokens else []):
            if token:
                try:
                    request_json(ISSUER + '/oauth2/revoke', {'token': token, 'client_id': CLIENT_ID}, form=True)
                except ConnectionError:
                    revoked = False
        return {'disconnected': True, 'revoked': revoked}
