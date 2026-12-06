"""Loopback preview and official Zhihu feed for 热榜一划."""

import argparse
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import mimetypes
import os
from pathlib import Path
import re
import socket
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from zhihu_comment_evidence import extract_comment_excerpts, lead_comment_evidence
from zhihu_takeaways import generate_takeaway


ROOT = Path(__file__).resolve().parent
PREVIEW_FILE = ROOT / "prototype" / "preview-feed.json"
API_ROOT = "https://developer.zhihu.com/api/v1"
ZHIDA_URL = "https://developer.zhihu.com/v1/chat/completions"
ZHIHU_ROOT = "https://www.zhihu.com"
CHINA_TIME = timezone(timedelta(hours=8))
QUOTA_IDS = "hot_list,question_discovery,zhihu_search,zhida_openai"
CACHE_SECONDS = 45 * 60
RETRY_SECONDS = 30
API_TIMEOUT = 5
ZHIDA_TIMEOUT = 8
REQUEST_SPACING = 1.15
RATE_LIMIT_RETRY_DELAY = 2.5
MAX_RETRY_DELAY = 8
TOPIC_TONES = ("blue", "amber", "teal", "purple", "rose")
QUESTION_PATH = re.compile(r"/question/([1-9][0-9]*)/?")
ANSWER_PATH = re.compile(r"(?:/question/([1-9][0-9]*))?/answer/([1-9][0-9]*)/?")
CONTENT_ID = re.compile(r"[1-9][0-9]*")
TOPIC_API_PATH = re.compile(r"/api/topics/([1-9][0-9]*)")
HOST_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", re.I)
SPACES = re.compile(r"\s+")


class FeedError(Exception):
    def __init__(self, code, message, status=502, retry_after=0):
        super().__init__(message)
        self.code = code
        self.status = status
        self.retry_after = retry_after

    def document(self):
        return {"code": self.code, "message": str(self)}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ContentParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.text = []
        self.images = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.hidden += 1
        if self.hidden:
            return
        if tag in {"br", "p", "div", "li", "blockquote"}:
            self.text.append(" ")
        if tag == "img":
            image = dict(attrs)
            for field in ("data-original", "data-actualsrc", "data-src", "src"):
                url = image_url(image.get(field))
                if url:
                    self.images.append(url)
                    break

    def handle_endtag(self, tag):
        if tag in {"script", "style"} and self.hidden:
            self.hidden -= 1
        if tag in {"p", "div", "li", "blockquote"}:
            self.text.append(" ")

    def handle_data(self, data):
        if not self.hidden:
            self.text.append(data)


def text_excerpt(value, limit):
    if not isinstance(value, str):
        return ""
    parser = ContentParser()
    parser.feed(value)
    text = SPACES.sub(" ", "".join(parser.text)).strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def safe_parsed_url(value):
    if not isinstance(value, str):
        return None
    try:
        url = urlsplit("https:" + value if value.startswith("//") else value)
        if url.scheme != "https" or url.port not in (None, 443) or url.username or url.password:
            return None
        return url
    except ValueError:
        return None


def zhihu_path(value):
    url = zhihu_url(value)
    return url.path if url else ""


def zhihu_url(value):
    url = safe_parsed_url(value)
    return url if url and url.hostname in {"www.zhihu.com", "zhihu.com"} else None


def image_url(value):
    url = safe_parsed_url(value)
    if url and (url.hostname == "zhimg.com" or (url.hostname or "").endswith(".zhimg.com")) and url.path != "/":
        return url._replace(fragment="").geturl()
    return None


def object_items(value):
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def vote_count(value):
    if type(value) is int and value >= 0:
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,15}", value):
        return int(value)
    return None


def record_image(record, body_fields):
    for field in body_fields:
        body = record.get(field)
        if isinstance(body, str):
            parser = ContentParser()
            parser.feed(body)
            if parser.images:
                return parser.images[0]
    return None


def request_json(api_path, args, secret):
    url = f"{API_ROOT}/{api_path}?{urlencode(args)}"
    payload = read_json(url, secret, API_TIMEOUT)
    if not isinstance(payload, dict) or payload.get("Code") not in (0, "0"):
        code = payload.get("Code") if isinstance(payload, dict) else None
        raise upstream_error(code)
    return payload.get("Data")


def request_zhida_json(args, secret):
    payload = read_json(ZHIDA_URL, secret, ZHIDA_TIMEOUT, body=json.dumps(args).encode("utf-8"))
    if not isinstance(payload, dict):
        raise upstream_error()
    error = payload.get("error")
    if isinstance(error, dict):
        raise upstream_error(error.get("code"))
    return payload


def read_json(url, secret, timeout, body=None):
    request = Request(url, data=body, headers={
        "Authorization": f"Bearer {secret}",
        "X-Request-Timestamp": str(int(time.time())),
        "Content-Type": "application/json",
        "Accept": "application/json",
    })
    try:
        with build_opener(NoRedirect).open(request, timeout=timeout) as response:
            return json.loads(response.read(2_000_001))
    except HTTPError as error:
        retry_after = error.headers.get("Retry-After") if error.headers else None
        raise upstream_error(error.code, retry_delay(retry_after)) from None
    except (URLError, OSError, ValueError):
        raise upstream_error() from None


def retry_delay(value):
    if not value:
        return 0
    try:
        return max(0, int(value))
    except ValueError:
        try:
            return max(0, parsedate_to_datetime(value).timestamp() - time.time())
        except (ValueError, TypeError, OverflowError, OSError):
            return 0


def upstream_error(code=None, retry_after=0):
    if code in (401, 20001, "20001"):
        return FeedError("credential_invalid", "知乎开放平台未认可这个 Access Secret。", 401)
    if code == 403:
        return FeedError("permission_denied", "当前知乎开放平台账号未获该接口权限。", 403)
    if code in (429, 30001, "30001", "rate_limit_exceeded"):
        return FeedError("rate_limited", "知乎开放平台暂时限流，请稍后重试。", 503, retry_after)
    if code in (30002, "30002"):
        return FeedError("quota_exhausted", "知乎接口的可用调用次数已用完。", 503)
    if code in (30003, "30003"):
        return FeedError("access_restricted", "知乎开放平台暂时限制了此接口的访问。", 403)
    return FeedError("zhihu_unavailable", "当前未能从知乎开放平台取得有效响应。", 502)


class FreeQuota:
    def __init__(self, remaining):
        self.remaining = remaining
        self.last_started = None
        self.retried = set()
        self.blocked = {}

    def request(self, secret, api_id, path, args):
        if api_id in self.blocked:
            raise self.blocked[api_id]
        try:
            return self.send(secret, api_id, path, args)
        except FeedError as error:
            if error.code == "rate_limited" and api_id != "zhida_openai":
                try:
                    return self.retry(secret, api_id, path, args, error)
                except FeedError as retry_error:
                    self.blocked[api_id] = retry_error
                    raise
            if error.code in {"credential_invalid", "permission_denied", "access_restricted", "quota_exhausted",
                              "quota_unavailable", "rate_limited"}:
                self.blocked[api_id] = error
            raise

    def send(self, secret, api_id, path, args):
        remaining = self.remaining.get(api_id)
        if remaining == 0:
            raise FeedError("quota_exhausted", "知乎今日接口限免额度已用完。", 503)
        if remaining is None:
            raise FeedError("quota_unavailable", "当前未取得知乎接口限免额度。", 503)
        self.remaining[api_id] = remaining - 1
        if self.last_started is not None:
            delay = self.last_started + REQUEST_SPACING - time.monotonic()
            if delay > 0:
                time.sleep(delay)
        self.last_started = time.monotonic()
        if api_id == "zhida_openai":
            return request_zhida_json(args, secret)
        return request_json(path, args, secret)

    def retry(self, secret, api_id, path, args, error):
        if api_id in self.retried or error.retry_after > MAX_RETRY_DELAY:
            raise error
        self.retried.add(api_id)
        time.sleep(max(RATE_LIMIT_RETRY_DELAY, error.retry_after))
        latest = available_quota(secret).get(api_id)
        if latest is None:
            self.remaining.pop(api_id, None)
        else:
            self.remaining[api_id] = min(self.remaining[api_id], latest)
        return self.send(secret, api_id, path, args)


def available_quota(secret):
    try:
        entries = request_json("quota", {"APIIDs": QUOTA_IDS}, secret)
    except FeedError as error:
        if error.code != "zhihu_unavailable":
            raise
        raise FeedError("quota_unavailable", "知乎限免额度暂时查不到，请稍后重试。", 503) from None
    if not isinstance(entries, list):
        raise FeedError("quota_unavailable", "知乎限免额度返回格式异常，请稍后重试。", 503)
    return {
        item["APIID"]: vote_count(item.get("RemainingQuota"))
        for item in object_items(entries)
        if isinstance(item.get("APIID"), str)
    }


def numbered_answer(value):
    return ANSWER_PATH.fullmatch(zhihu_path(value))


def canonical_answer(question_id, answer_id):
    return f"{ZHIHU_ROOT}/question/{question_id}/answer/{answer_id}"


def answer_items(secret, quota, api_id, endpoint, args):
    data = quota.request(secret, api_id, endpoint, args)
    if not isinstance(data, dict) or not isinstance(data.get("Items"), list):
        raise FeedError("zhihu_unavailable", "知乎回答接口返回格式异常。")
    return object_items(data["Items"])


def discovery_answers(secret, quota, question_id, question_url):
    answers = {}
    items = answer_items(secret, quota, "question_discovery", "content/question_answers", {
        "QuestionUrl": question_url, "Offset": 0, "Limit": 20,
    })
    for item in items:
        match = numbered_answer(item.get("Url"))
        token = str(item.get("ContentToken", ""))
        if match and (match.group(1) not in (None, question_id) or (token and token != match.group(2))):
            continue
        if not match and (str(item.get("ContentType", "")).lower() != "answer" or not CONTENT_ID.fullmatch(token)):
            continue
        answer_id = match.group(2) if match else token
        answer = answers.setdefault(answer_id, {"url": canonical_answer(question_id, answer_id), "answerId": answer_id})
        if match and match.group(1):
            answer["url"] = zhihu_url(item["Url"]).geturl()
        summary = text_excerpt(item.get("Summary"), 130)
        if summary:
            answer["summary"] = summary
        original = record_image(item, ("Content", "ContentHtml", "Summary"))
        if original:
            answer["bodyImage"] = original
    return answers


def search_answers(secret, quota, query, ranked=True):
    args = {"Query": query, "Count": 10}
    if ranked:
        args["SortBy"] = "VoteUpCount:desc"
    return answer_items(secret, quota, "zhihu_search", "content/zhihu_search", args)


def merge_search_answers(results, question_id, title, answers):
    for item in results:
        match = numbered_answer(item.get("Url"))
        if not match or match.group(1) not in (None, question_id):
            continue
        answer_id = match.group(2)
        if match.group(1) is None and answer_id not in answers:
            continue
        token = str(item.get("ContentID", ""))
        if token and token != answer_id:
            continue
        answer = answers.setdefault(answer_id, {"url": canonical_answer(question_id, answer_id), "answerId": answer_id})
        answer["url"] = zhihu_url(item["Url"]).geturl()
        display_title = text_excerpt(item.get("Title"), 130)
        if display_title and display_title != title:
            answer["title"] = display_title
        for field, remote, length in (("author", "AuthorName", 35), ("summary", "ContentText", 130)):
            value = text_excerpt(item.get(remote), length)
            if value:
                answer[field] = value
        votes = vote_count(item.get("VoteUpCount"))
        if votes is not None:
            answer["voteUpCount"] = votes
        excerpts = extract_comment_excerpts(item, text_excerpt)
        if excerpts:
            answer["commentExcerpts"] = excerpts
        original = record_image(item, ("Content", "ContentHtml", "ContentText"))
        if original:
            answer["bodyImage"] = original


def public_answer(answer):
    return {field: value for field, value in answer.items() if field not in {"bodyImage", "commentExcerpts"}}


def question_image(item, search, question_id):
    original = record_image(item, ("Detail", "Content", "ContentHtml", "Summary"))
    if original:
        return original
    for result in search:
        match = QUESTION_PATH.fullmatch(zhihu_path(result.get("Url")))
        if match and match.group(1) == question_id:
            original = record_image(result, ("Detail", "Content", "ContentHtml", "ContentText"))
            if original:
                return original
    return None


def topic_stub(question_id, item, index):
    title = text_excerpt(item.get("Title"), 240)
    summary = text_excerpt(item.get("Summary"), 220)
    question_url = f"{ZHIHU_ROOT}/question/{question_id}"
    question = {"url": question_url, "title": title, "summary": summary,
                "answers": [], "detailPending": True}
    thumbnail = image_url(item.get("ThumbnailUrl"))
    if thumbnail:
        question["image"] = {"url": thumbnail, "alt": title, "label": "知乎热榜缩略图", "source": question_url}
    return {"id": question_id, "title": title, "context": summary,
            "tone": TOPIC_TONES[index % len(TOPIC_TONES)], "question": question}


def topic_detail(secret, quota, topic, item):
    question_id = topic["id"]
    question = {**topic["question"]}
    question.pop("detailPending", None)
    title = question["title"]
    question_url = question["url"]
    errors = {}
    try:
        answers = discovery_answers(secret, quota, question_id, question_url)
    except FeedError as error:
        logging.info("Zhihu answer discovery unavailable: %s", error.code)
        errors["discovery"] = error.code
        answers = {}
    try:
        search = search_answers(secret, quota, title)
    except FeedError as error:
        logging.info("Zhihu answer search unavailable: %s", error.code)
        errors["search"] = error.code
        search = []
    merge_search_answers(search, question_id, title, answers)
    if "search" not in errors and not any(answer.get("commentExcerpts") for answer in answers.values()):
        try:
            relevant = search_answers(secret, quota, title, ranked=False)
            merge_search_answers(relevant, question_id, title, answers)
            search += relevant
        except FeedError as error:
            logging.info("Zhihu relevance search unavailable: %s", error.code)
            errors["search"] = error.code
    ranked = sorted(answers.values(), key=lambda answer: answer.get("voteUpCount", -1), reverse=True)
    liked = [answer for answer in ranked if answer.get("voteUpCount", 0) > 0]
    image = None
    original = question_image(item, search, question_id)
    if original:
        image = {"url": original, "alt": title, "label": "知乎问题原图", "source": question_url}
    else:
        for answer in liked:
            if answer.get("bodyImage"):
                image = {"url": answer["bodyImage"], "alt": title, "label": "知乎同题高赞回答配图", "source": answer["url"]}
                if answer.get("author"):
                    image["credit"] = answer["author"]
                break
    if image:
        question["image"] = image
    question["answers"] = [public_answer(answer) for answer in ranked[:3]]
    if errors:
        question["answerErrors"] = errors
        if question["answers"]:
            question["answersNote"] = "部分同题回答暂未取到，已知赞同数的回答按赞同数排序。"
        else:
            question["answersNote"] = "回答接口暂未返回可核验的同题回答，可打开知乎原题浏览。"
    elif not question["answers"]:
        question["answersNote"] = "当前未找到可核验的同题回答，可打开知乎原题浏览。"
    elif any("voteUpCount" not in answer for answer in question["answers"]):
        question["answersNote"] = "已知赞同数的回答按赞同数排序。"
    lead = next((answer for answer in ranked if answer.get("commentExcerpts")), None)
    evidence = lead_comment_evidence(lead, errors.get("search"))
    question["commentEvidence"] = evidence
    question["takeawayStatus"] = evidence["status"]
    if evidence["sources"]:
        try:
            takeaway = generate_takeaway(title, lead, evidence["sources"],
                                         lambda body: quota.request(secret, "zhida_openai", "chat/completions", body))
        except FeedError as error:
            logging.info("Zhihu comment takeaway unavailable: %s", error.code)
            question["takeawayStatus"] = error.code
        else:
            if takeaway:
                question["takeaway"] = takeaway
                question["takeawayAnswer"] = public_answer(lead)
                question["takeawayStatus"] = "ready"
            else:
                question["takeawayStatus"] = "model_unverified"
    return {**topic, "question": question}


def build_feed(secret):
    quota = FreeQuota(available_quota(secret))
    data = quota.request(secret, "hot_list", "content/hot_list", {"Limit": 30})
    fetched = datetime.now(CHINA_TIME)
    items = data.get("Items") if isinstance(data, dict) else None
    selected = {}
    for item in object_items(items):
        match = QUESTION_PATH.fullmatch(zhihu_path(item.get("Url")))
        if match and text_excerpt(item.get("Title"), 240):
            selected.setdefault(match.group(1), item)
    if not selected:
        raise FeedError("feed_empty", "知乎当前热榜未返回可核验的题目。", 503)
    topics = [topic_stub(question_id, item, index)
              for index, (question_id, item) in enumerate(selected.items())]
    topics[0] = topic_detail(secret, quota, topics[0], selected[topics[0]["id"]])
    feed = {"date": fetched.date().isoformat(), "fetchedAt": fetched.isoformat(), "source": "zhihu", "topics": topics}
    return feed, selected, quota


def read_preview():
    return json.loads(PREVIEW_FILE.read_text(encoding="utf-8"))


class FeedSession:
    def __init__(self, production=False):
        self.environment_secret = os.environ.get("ZHIHU_ACCESS_SECRET", "").strip()
        self.secret = self.environment_secret
        self.preview = read_preview() if production else None
        self.lock = threading.Lock()
        self.cache = None
        self.topic_sources = {}
        self.quota = None
        self.fresh_until = 0
        self.last_error = None
        self.retry_after = 0

    def refresh(self, secret):
        feed, sources, quota = build_feed(secret)
        self.cache = feed
        self.topic_sources = sources
        self.quota = quota
        self.fresh_until = time.monotonic() + CACHE_SECONDS
        self.last_error = None
        return feed

    def today(self):
        if self.cache and self.cache["date"] == datetime.now(CHINA_TIME).date().isoformat():
            return self.cache
        return None

    def get(self):
        with self.lock:
            if not self.secret:
                if self.preview:
                    return self.preview
                raise FeedError("credential_required", "需先连接知乎开放平台。", 503)
            now = time.monotonic()
            if self.today() and now < self.fresh_until:
                return self.cache
            if not self.last_error or now >= self.retry_after:
                try:
                    return self.refresh(self.secret)
                except FeedError as error:
                    self.last_error = error
                    self.retry_after = time.monotonic() + RETRY_SECONDS
                    logging.info("Zhihu feed refresh failed: %s", error.code)
            if self.preview:
                return {**self.preview, "fallbackReason": self.last_error.code}
            if self.today():
                return {**self.cache, "stale": True, "notice": str(self.last_error)}
            raise self.last_error

    def connect(self, secret):
        with self.lock:
            if self.preview:
                raise FeedError("not_found", "找不到接口。", 404)
            if self.environment_secret:
                raise FeedError("credential_configured", "服务已通过环境变量配置知乎凭证。", 409)
            if secret == self.secret and self.today() and time.monotonic() < self.fresh_until:
                return self.cache
            feed = self.refresh(secret)
            self.secret = secret
            return feed

    def topic(self, topic_id):
        with self.lock:
            if self.preview and (not self.today() or self.last_error):
                for topic in self.preview["topics"]:
                    if topic["id"] == topic_id:
                        return topic
                raise FeedError("topic_not_found", "该题目暂未包含在演示牌组中。", 404)
            if not self.secret:
                raise FeedError("credential_required", "需先连接知乎开放平台。", 503)
            if not self.today() or topic_id not in self.topic_sources:
                raise FeedError("topic_not_found", "该题目暂未包含在当前热榜中。", 404)
            topics = self.cache["topics"]
            for index, topic in enumerate(topics):
                if topic["id"] == topic_id:
                    break
            if not topic["question"].get("detailPending"):
                return topic
            enriched = topic_detail(self.secret, self.quota, topic, self.topic_sources[topic_id])
            self.cache = {**self.cache, "topics": [*topics[:index], enriched, *topics[index + 1:]]}
            return enriched


def public_hostname(authority):
    if not authority or authority.endswith(":") or any(char.isspace() or char in "/\\@?#" for char in authority):
        return None
    try:
        parsed = urlsplit(f"http://{authority}")
        host = (parsed.hostname or "").rstrip(".")
        valid_name = len(host) <= 253 and all(HOST_LABEL.fullmatch(label) for label in host.split("."))
        if valid_name and (parsed.port is None or parsed.port > 0):
            return host
    except ValueError:
        pass
    return None


class PreviewServer(ThreadingHTTPServer):
    def __init__(self, port, bind_host="127.0.0.1", production=False, public_hosts=()):
        super().__init__((bind_host, port), PreviewHandler)
        actual_port = self.server_port
        self.hosts = {f"127.0.0.1:{actual_port}", f"localhost:{actual_port}"}
        self.production = production
        self.public_hosts = set(public_hosts)
        self.feed = FeedSession(production)


class PreviewHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        # Avoid logging user request paths, headers or bodies.
        pass

    def send_body(self, status, body, mime_type, head_only=False):
        self.send_response(status)
        self.send_header("Content-Type", mime_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def send_json(self, document, status=200, head_only=False):
        body = json.dumps(document, ensure_ascii=False).encode("utf-8")
        self.send_body(status, body, "application/json; charset=utf-8", head_only)

    def send_error_json(self, error, head_only=False):
        self.send_json({"error": error.document()}, error.status, head_only)

    def check_host(self, health=False):
        hosts = self.headers.get_all("Host", [])
        if len(hosts) == 1:
            if self.server.production:
                hostname = public_hostname(hosts[0])
                if hostname and (health or not self.server.public_hosts or hostname in self.server.public_hosts):
                    return
            elif hosts[0] in self.server.hosts:
                return
        raise FeedError("invalid_host", "请从当前部署的地址打开。", 403)

    def do_GET(self):
        self.get_resource(head_only=False)

    def do_HEAD(self):
        self.get_resource(head_only=True)

    def get_resource(self, head_only):
        try:
            path = urlsplit(self.path).path
            self.check_host(health=path == "/healthz")
            topic_path = TOPIC_API_PATH.fullmatch(path)
            if path == "/healthz":
                self.send_json({"status": "ok"}, head_only=head_only)
            elif path == "/api/feed" or topic_path:
                if self.headers.get("Sec-Fetch-Site") not in (None, "none", "same-origin"):
                    raise FeedError("invalid_origin", "请从本地预览页面读取热榜。", 403)
                document = ({"topic": self.server.feed.topic(topic_path.group(1))} if topic_path
                            else self.server.feed.get())
                self.send_json(document, head_only=head_only)
            elif path in {"/", "/prototype", "/explore"}:
                to = "/explore/" if path == "/explore" else "/prototype/"
                self.send_response(302)
                self.send_header("Location", to)
                self.send_header("Content-Length", "0")
                self.end_headers()
            else:
                self.serve_static(path, head_only)
        except FeedError as error:
            self.send_error_json(error, head_only)
        except ValueError:
            self.send_error_json(FeedError("invalid_request", "无法读取请求。", 400), head_only)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def serve_static(self, path, head_only):
        parts = unquote(path).lstrip("/").split("/")
        if parts[0] not in {"prototype", "explore"} or any(part.startswith(".") for part in parts):
            raise FeedError("not_found", "找不到页面。", 404)
        base = ROOT / parts[0]
        file = base.joinpath(*parts[1:]).resolve()
        if file == base and path.endswith("/"):
            file = (base / "index.html").resolve()
        if not file.is_relative_to(base) or not file.is_file():
            raise FeedError("not_found", "找不到页面。", 404)
        mime_type = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        if mime_type.startswith("text/") or mime_type in {"application/javascript", "application/json"}:
            mime_type += "; charset=utf-8"
        self.send_body(200, file.read_bytes(), mime_type, head_only)

    def do_POST(self):
        try:
            self.check_host()
            if self.server.production or self.path != "/api/session/credential":
                raise FeedError("not_found", "找不到接口。", 404)
            host = self.headers.get("Host")
            if self.headers.get_all("Origin") != [f"http://{host}"] or self.headers.get("Sec-Fetch-Site") not in (None, "same-origin"):
                raise FeedError("invalid_origin", "请从本地预览页面连接知乎。", 403)
            if self.headers.get_content_type() != "application/json":
                raise FeedError("invalid_request", "无法读取知乎凭证。", 400)
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 2048 or self.headers.get("Transfer-Encoding"):
                raise FeedError("invalid_request", "无法读取知乎凭证。", 400)
            self.connection.settimeout(5)
            value = json.loads(self.rfile.read(size))
            secret = value.get("accessSecret") if isinstance(value, dict) else None
            secret = secret.strip() if isinstance(secret, str) else ""
            if not re.fullmatch(r"[\x21-\x7e]{1,1024}", secret):
                raise FeedError("invalid_credential_format", "请输入有效的知乎 Access Secret。", 400)
            self.send_json(self.server.feed.connect(secret))
        except FeedError as error:
            logging.info("Zhihu connection rejected: %s", error.code)
            self.send_error_json(error)
        except (ValueError, socket.timeout):
            self.send_error_json(FeedError("invalid_request", "无法读取知乎凭证。", 400))
        except (BrokenPipeError, ConnectionResetError):
            pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=os.environ.get("PORT", "8846"))
    parser.add_argument("--host", default=os.environ.get("BIND_HOST"))
    args = parser.parse_args()
    production = os.environ.get("APP_ENV", "").lower() == "production"
    bind_host = args.host or ("0.0.0.0" if production else "127.0.0.1")
    if not production and bind_host not in {"127.0.0.1", "localhost"}:
        parser.error("Set APP_ENV=production for a non-loopback bind.")
    public_hosts = {public_hostname(host.strip()) for host in os.environ.get("PUBLIC_HOSTS", "").split(",") if host.strip()}
    if None in public_hosts:
        parser.error("PUBLIC_HOSTS must be a comma-separated list of valid host names.")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    with PreviewServer(args.port, bind_host, production, public_hosts) as server:
        logging.info("Listening on http://%s:%s/prototype/", bind_host, server.server_port)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
