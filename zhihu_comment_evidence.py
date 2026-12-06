"""Extract bounded evidence from the official Zhihu search result."""


MAX_COMMENTS = 6
MAX_COMMENT_CHARS = 210


def extract_comment_excerpts(item, text_excerpt):
    comments = item.get("CommentInfoList")
    if not isinstance(comments, list):
        return []
    excerpts = []
    seen = set()
    for comment in comments:
        if not isinstance(comment, dict):
            continue
        excerpt = text_excerpt(comment.get("Content"), MAX_COMMENT_CHARS)
        if len(excerpt) < 8 or excerpt in seen:
            continue
        seen.add(excerpt)
        excerpts.append(excerpt)
        if len(excerpts) == MAX_COMMENTS:
            break
    return excerpts


def lead_comment_evidence(answer, search_error):
    # The public API returns comment excerpts without per-comment IDs or URLs.
    excerpts = answer.get("commentExcerpts", []) if answer else []
    sources = [
        {"id": f"c{index}", "text": excerpt, "url": answer["url"], "answerId": answer["answerId"]}
        for index, excerpt in enumerate(excerpts, 1)
    ]
    status = "unavailable" if search_error else "not_returned"
    return {"status": "available" if sources else status, "sources": sources}
