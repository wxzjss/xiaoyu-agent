"""AIHub component transport. Run only after a fresh access check and explicit consent.
Use an application-owned install callback. No remote commands, login cookies or bearer tokens.
"""
import hashlib
import json
import os
import re
import tempfile
from http.client import HTTPException
from pathlib import Path
from time import monotonic
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit, urlencode
from urllib.request import Request, HTTPRedirectHandler, build_opener

API = 'https://ai.zhmicroera.com/api/v2/components/'
LIMIT = 256 * 1024 * 1024


class DownloadFailed(ValueError):
    pass


class RedirectPolicy(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dest = urlsplit(newurl)
        if (urlsplit(req.full_url).netloc != 'github.com' or req.get_method() != 'GET'
                or dest.scheme != 'https' or dest.netloc != 'release-assets.githubusercontent.com'
                or not dest.path.startswith('/github-production-release-asset/') or dest.fragment):
            raise ValueError('下载跳转不受支持')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _urls(query):
    req = Request(API + 'resolve?' + urlencode(query), headers={'Accept': 'application/json'})
    with build_opener(RedirectPolicy()).open(req, timeout=12) as response:
        value = json.loads(response.read(131072))
    if not isinstance(value, list) or not 1 <= len(value) <= 64 or not all(isinstance(u, str) for u in value):
        raise DownloadFailed('下载地址格式无效')
    return value


def _hash(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(262144), b''):
            h.update(chunk)
    return h.hexdigest()


def _transfer(url, path, size, expected):
    req = Request(url, headers={'User-Agent': 'AIHub-Components/1', 'Accept': 'application/octet-stream, application/zip, */*'})
    deadline = monotonic() + 150
    h = hashlib.sha256()
    total = 0
    with build_opener(RedirectPolicy()).open(req, timeout=20) as response, path.open('xb') as output:
        length = response.headers.get('Content-Length')
        if (response.status != 200 or length is not None and (int(length) > LIMIT or size is not None and int(length) != size)
                or response.headers.get_content_type() in ('text/html', 'application/json', 'application/xhtml+xml')):
            raise ValueError('无效文件')
        while True:
            if monotonic() > deadline:
                raise TimeoutError('下载超时')
            chunk = response.read1(262144)
            if not chunk:
                break
            total += len(chunk)
            if total > (size or LIMIT):
                raise ValueError('文件过大')
            output.write(chunk)
            h.update(chunk)
    if (size is not None and total != size) or h.hexdigest() != expected:
        raise ValueError('组件校验失败')


class ComponentManager:
    def __init__(self, *, sha256, asset_id=None, component=None, size=None):
        if not re.fullmatch('[0-9a-f]{64}', sha256):
            raise ValueError('缺少本机可信摘要')
        if not (asset_id or component) or (size is not None and not 0 < size <= LIMIT):
            raise ValueError('请检查本机组件配置')
        self.query = {'asset_id': asset_id} if asset_id else {'component': component}
        self.sha256 = sha256
        self.size = size

    def check(self, path):
        path = Path(path)
        return (path.is_file() and not path.is_symlink() and path.stat().st_size <= LIMIT
                and _hash(path) == self.sha256)

    def _resolve(self):
        try:
            lines = _urls(self.query)
        except HTTPError as exc:
            exc.close()
            if exc.code == 404:
                raise DownloadFailed('当前组件已停用或版本不匹配，请检查助手更新或联系支持。') from None
            raise DownloadFailed('组件服务暂时不可用，请稍后再试。') from None
        except (OSError, HTTPException, ValueError):
            raise DownloadFailed('无法核实组件线路，请检查网络后重试。') from None
        valid = []
        for i, raw in enumerate(lines):
            if '?' in raw or '.myqcloud.com/' in raw:
                try:
                    cos = urlsplit(raw)
                    params = parse_qs(cos.query, keep_blank_values=True, strict_parsing=True, max_num_fields=12)
                    if (i == len(lines) - 2 and cos.scheme == 'https' and not cos.fragment
                            and re.fullmatch(r'[a-z0-9-]+-[1-9][0-9]+\.cos\.[a-z0-9-]+\.myqcloud\.com', cos.netloc)
                            and cos.path in ('/aihub/packages/components/desktop/' + self.sha256 + ext
                                             for ext in ('.zip', '.rbz'))
                            and set(params) == {'q-sign-algorithm', 'q-ak', 'q-sign-time', 'q-key-time',
                                                'q-header-list', 'q-url-param-list', 'q-signature'}
                            and all(len(v) == 1 for v in params.values())
                            and params['q-sign-algorithm'] == ['sha1'] and params['q-header-list'] == ['host']
                            and params['q-url-param-list'] == [''] and params['q-ak'][0]
                            and re.fullmatch(r'[a-f0-9]{40}', params['q-signature'][0])
                            and params['q-sign-time'] == params['q-key-time']
                            and re.fullmatch(r'\d+;\d+', params['q-sign-time'][0])):
                        valid.append((raw, 'tencent-cos'))
                except ValueError:
                    pass
                continue
            url = urlsplit(raw)
            host = url.netloc
            official = host in ('github.com', 'codeload.github.com')
            if (url.scheme != 'https' or url.query or url.fragment or not re.fullmatch(r'[a-z0-9.-]+\.[a-z]{2,24}', host)
                    or official != (i == len(lines) - 1) or (not official and not url.path.startswith('/https://github.com/'))):
                raise DownloadFailed('平台返回的下载地址不符合要求')
            valid.append((raw, 'github.com' if official else host))
        if not valid or valid[-1][1] != 'github.com':
            raise DownloadFailed('缺少官方源')
        return valid

    def download(self, path):
        path = Path(path)
        if self.check(path):
            return 'cache'
        for url, host in self._resolve():
            with tempfile.TemporaryDirectory(dir=path.parent, prefix='channel-') as tmp:
                part = Path(tmp) / 'download.part'
                try:
                    _transfer(url, part, self.size, self.sha256)
                except HTTPError as exc:
                    exc.close()
                    continue
                except (OSError, HTTPException, ValueError):
                    continue
                os.replace(part, path)
                return host
        raise DownloadFailed('平台线路和 GitHub 官方源均未取得校验通过的组件，已停止安装。')

    def install(self, path, installer, *, confirmed=False):
        if confirmed is not True:
            raise PermissionError('请先确认安装')
        self.download(path)
        if not self.check(path):
            raise DownloadFailed('安装前组件校验失败')
        return installer(Path(path))

