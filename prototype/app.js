"use strict";

const directions = { agree: "赞同", disagree: "反对" };
const tutorialKey = "relai-tutorial-v2";
const keyActions = { ArrowLeft: "agree", ArrowRight: "disagree", ArrowUp: "skip" };
const query = new URLSearchParams(location.search);
const connectMode = query.has("connect");
const previewMode = query.has("preview") || location.hostname.endsWith(".github.io");
const number = new Intl.NumberFormat("zh-CN");
const deckDate = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "long", day: "numeric" });
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const element = (id) => document.getElementById(id);
const cardStack = element("card-stack");
const card = element("topic-card");
const cover = element("card-cover");
const coverPhoto = element("cover-photo");
const coverCaption = element("cover-caption");
const questionPanel = element("question-panel");
const questionImage = element("question-image");
const questionImageLink = element("question-image-link");
const questionLayout = document.querySelector(".layout");
const promptView = element("prompt-view");
const resultView = element("result-view");
const resultCard = resultView.querySelector(".result-card");
const completeView = element("complete-view");
const title = element("topic-title");
const resultHeading = element("result-heading");
const announcement = element("announcement");
const progress = element("progress");
const feedStatus = element("feed-status");
const credentialForm = element("credential-form");
const reloadFeed = element("reload-feed");
const retryTopic = element("retry-topic");
const loadingTopics = new Set();
const topicErrors = new WeakMap();

let topics = [];
let storageKey;
let storageFailed = false;
let state = { position: 0, choices: {} };
let feedReady = false;
let feedSource;
let tutorialOpen = !connectMode && shouldShowTutorial();
let gesture;
let dragFrame;
let reboundTimer;
let voting = false;
let connecting = false;

function loadState() {
  const emptyState = { position: 0, choices: {} };

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved || !Number.isInteger(saved.position) || saved.position < 0) {
      return emptyState;
    }

    const choices = Object.fromEntries(Object.entries(saved.choices ?? {}).filter(([id, choice]) =>
      /^\d+$/.test(id) && (choice?.action === "skipped" ||
        (Object.hasOwn(directions, choice?.action) && trustedUrl(choice.answer?.url)))
    ));

    const sameDeck = Array.isArray(saved.topicIds) && saved.topicIds.length === topics.length &&
      topics.every((topic, index) => topic.id === saved.topicIds[index]);
    const firstUnseen = topics.findIndex((topic) => !Object.hasOwn(choices, topic.id));
    return { position: sameDeck ? Math.min(saved.position, topics.length) : (firstUnseen < 0 ? topics.length : firstUnseen), choices };
  } catch {
    storageFailed = true;
    return emptyState;
  }
}

function saveState() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ ...state, topicIds: topics.map((topic) => topic.id) }));
  } catch {
    storageFailed = true;
  }

  if (storageFailed) {
    element("privacy-note").textContent = "当前浏览器无法保存表态记录";
  }
}

function getTopic() {
  return topics[state.position];
}

function getVoteCount() {
  return Object.values(state.choices).filter(({ action }) => Object.hasOwn(directions, action)).length;
}

function getNextPosition() {
  const next = topics.findIndex((topic, index) => index > state.position && !Object.hasOwn(state.choices, topic.id));
  return next < 0 ? topics.length : next;
}

function shouldShowTutorial() {
  try {
    return localStorage.getItem(tutorialKey) !== "done";
  } catch {
    return true;
  }
}

function finishTutorial() {
  tutorialOpen = false;
  try {
    localStorage.setItem(tutorialKey, "done");
  } catch {
    element("privacy-note").textContent = "当前浏览器无法保存教程进度";
  }
  announcement.textContent = "练习完成，已返回今日牌组";
}

function trustedUrl(value, hosts = ["zhihu.com"]) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password &&
        hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) return url.href;
  } catch {
    return undefined;
  }
  return undefined;
}

function setImage(image, source, companions = []) {
  const local = feedSource === "preview" && /^assets\/[a-z0-9-]+\.(jpg|png|webp)$/.test(source?.url);
  const url = local ? new URL(source.url, location.href).href : trustedUrl(source?.url, ["zhimg.com", "zhihu.com"]);
  image.alt = source?.alt ?? "";
  if ((image.getAttribute("src") || undefined) === url) return;

  image.hidden = true;
  companions.forEach((companion) => { companion.hidden = true; });
  if (url) image.src = url;
  else image.removeAttribute("src");
}

function bindImageVisibility(image, companions) {
  image.addEventListener("load", () => {
    image.hidden = false;
    companions.forEach((companion) => { companion.hidden = false; });
  });
  image.addEventListener("error", () => {
    image.hidden = true;
    companions.forEach((companion) => { companion.hidden = true; });
  });
}

function setSource(link, href, label) {
  link.href = href;
  link.textContent = label;
  const arrow = document.createElement("span");
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "↗";
  link.append(" ", arrow);
}

function rankedAnswers(question) {
  return (Array.isArray(question.answers) ? question.answers : [])
    .filter((answer) => answer && trustedUrl(answer.url))
    .sort((first, second) => (second.voteUpCount ?? -1) - (first.voteUpCount ?? -1));
}

function leadAnswer(topic) {
  const { takeaway, commentEvidence } = topic.question;
  const source = trustedUrl(takeaway?.sourceUrl);
  if (source && typeof takeaway.text === "string" && takeaway.text.trim() &&
      Number.isInteger(takeaway.commentCount) && takeaway.commentCount > 0) {
    const sources = Array.isArray(commentEvidence?.sources) ? commentEvidence.sources : [];
    const sourceIds = Array.isArray(takeaway.sourceIds) ? takeaway.sourceIds : [];
    const excerpts = sources.filter((comment) =>
      comment && sourceIds.includes(comment.id) && trustedUrl(comment.url) === source && typeof comment.text === "string"
    ).slice(0, 6).map((comment) => comment.text);
    return { kind: "takeaway", summary: takeaway.text, commentCount: takeaway.commentCount, url: source, excerpts };
  }
  return rankedAnswers(topic.question)[0];
}

function renderPrompt(topic, answer = leadAnswer(topic)) {
  const index = String(state.position + 1).padStart(2, "0");
  const image = topic.question.image;
  element("cover-index").textContent = `议题 ${index}`;
  coverCaption.textContent = image?.label ?? "";
  cover.dataset.tone = topic.tone ?? "civic";
  setImage(coverPhoto, image, [coverCaption]);
  element("topic-category").textContent = feedSource === "preview" ? "演示牌组 · 知乎讨论" : "知乎热榜 · 今日议题";
  title.textContent = topic.title;
  const context = element("topic-context");
  const meta = element("lead-meta");
  const failed = topicErrors.has(topic);
  let answerStatus = "暂未取得可表态的回答 · 可以上滑跳过";
  if (topic.question.answerErrors?.search === "rate_limited") answerStatus = "知乎暂时限制了回答请求 · 可以上滑跳过";
  if (topic.question.detailPending) answerStatus = failed ? topicErrors.get(topic) : "正在读取同题回答…";
  const isTakeaway = answer?.kind === "takeaway";
  if (isTakeaway) {
    meta.textContent = `AI 看点 · 据 ${number.format(answer.commentCount)} 条知乎评论归纳`;
  } else if (feedSource === "preview" && answer) {
    meta.textContent = "演示看点 · 据知乎原文整理";
  } else if (answer) {
    const label = answer.voteUpCount > 0 ? "高赞回答" : "知乎回答";
    meta.textContent = `${label} · ${answer.author || "为这条回答表态"}`;
  } else {
    meta.textContent = answerStatus;
  }
  context.textContent = answer ? (answer.summary || answer.title || "打开知乎原文查看这条回答。") : (topic.context ?? "");
  context.hidden = !context.textContent || context.textContent === topic.title;
  card.toggleAttribute("data-answer-ready", Boolean(answer));
  card.toggleAttribute("data-takeaway", isTakeaway);
  retryTopic.hidden = !failed;
  let linkLabel = answer ? "先看这条回答" : "先看知乎问题";
  if (isTakeaway) linkLabel = "看评论所在回答";
  else if (feedSource === "preview" && answer) linkLabel = "看这个看点的出处";
  setSource(element("prompt-source"), answer?.url || topic.question.url, linkLabel);
}

function renderQuestionPanel(topic, answer) {
  const question = topic?.question;
  questionPanel.hidden = !question;
  element("question-jump").hidden = !question;
  questionLayout.toggleAttribute("data-question-open", Boolean(question));
  if (!question) return;

  element("question-title").textContent = question.title;
  const note = element("question-source-note");
  note.textContent = feedSource === "preview" ? "演示议题 · 知乎公开资料" : "知乎开放平台 · 内容快照";
  note.hidden = false;
  const summary = element("question-summary");
  summary.textContent = question.summary ?? "";
  summary.hidden = !question.summary;
  element("question-open-link").href = question.url;

  const credit = element("question-cover-link");
  const imageSource = trustedUrl(question.image?.source);
  credit.hidden = !imageSource;
  if (imageSource) {
    questionImageLink.href = imageSource;
    credit.href = imageSource;
    const label = question.image.credit ? `${question.image.label} · ${question.image.credit}` : question.image.label;
    credit.textContent = `${label} ↗`;
  }
  setImage(questionImage, imageSource ? question.image : undefined, [questionImageLink]);
  renderTakeawaySources(answer);
  renderAnswers(question);
}

function renderTakeawaySources(answer) {
  const section = element("takeaway-sources");
  section.hidden = answer?.kind !== "takeaway";
  if (section.hidden) return;
  element("takeaway-source-summary").textContent = answer.summary;
  const excerpts = Array.isArray(answer.excerpts) ? answer.excerpts : [];
  const list = element("takeaway-source-list");
  list.hidden = !excerpts.length;
  list.replaceChildren(...excerpts.map((text) => {
    const item = document.createElement("li");
    item.className = "question-answer question-answer-summary";
    item.textContent = text;
    return item;
  }));
  setSource(element("takeaway-source-link"), answer.url, "看这些评论所在的回答");
}

function renderAnswers(question) {
  const listed = rankedAnswers(question).slice(0, 3);
  const ranked = listed.length && listed.every((answer) => answer.voteUpCount > 0);
  element("question-answers-title").textContent = feedSource === "preview" ? "知乎资料" : (ranked ? "高赞回答" : "知乎回答");
  const note = element("question-answers-note");
  if (feedSource !== "preview" && listed.length && listed.every((answer) => answer.voteUpCount == null)) {
    note.textContent = "暂缺赞同数，按知乎接口顺序展示。";
  } else {
    note.textContent = question.answersNote || (listed.length ? "" : "暂未取得同题回答，可以去原题查看。");
  }
  note.hidden = !note.textContent;

  element("question-answer-list").replaceChildren(...listed.map((answer) => {
    const item = document.createElement("li");
    item.className = "question-answer";
    const meta = document.createElement("p");
    meta.className = "question-answer-meta";
    const author = document.createElement("strong");
    author.textContent = answer.author || "知乎回答";
    meta.append(author);
    if (Number.isInteger(answer.voteUpCount) && answer.voteUpCount >= 0) {
      const votes = document.createElement("span");
      votes.textContent = `${number.format(answer.voteUpCount)} 赞同`;
      meta.append(votes);
    }
    item.append(meta);

    const excerpt = answer.summary || answer.title;
    if (excerpt) {
      const summary = document.createElement("p");
      summary.className = "question-answer-summary";
      summary.textContent = excerpt;
      item.append(summary);
    }
    const source = document.createElement("a");
    source.className = "question-answer-link";
    source.href = trustedUrl(answer.url);
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.textContent = feedSource === "preview" ? "打开知乎原文 ↗" : "看这条回答 ↗";
    item.append(source);
    return item;
  }));
}

function renderResult(topic, { action, answer }) {
  const choiceTag = element("choice-tag");
  const isTakeaway = answer.kind === "takeaway";
  const isPreview = feedSource === "preview";
  choiceTag.dataset.choice = action;
  choiceTag.textContent = `已${directions[action]}`;
  element("result-topic").textContent = topic.title;
  element("reward-title").textContent = `今天第 ${number.format(getVoteCount())} 次表态`;
  resultHeading.textContent = `已${directions[action]}${isTakeaway || isPreview ? "这个看点" : "这条回答"}`;
  element("result-caption").textContent = isTakeaway || isPreview ? answer.summary :
    (answer.author ? `来自知乎用户 ${answer.author} 的回答` : "你的立场已在本机记录。");

  const label = isTakeaway ? "看评论所在回答" : (isPreview ? "看这个看点的出处" : "看这条回答");
  setSource(element("result-source"), answer.url, label);
  element("next-topic").firstChild.textContent = getNextPosition() === topics.length ? "完成 " : "下一张 ";
}

function syncResultHeight() {
  if (resultView.hidden) return;
  resultCard.style.setProperty("--rendered-topic-height", getComputedStyle(card).height);
}

function render({ focus = false, reward = false } = {}) {
  const topic = getTopic();
  const choice = topic ? state.choices[topic.id] : undefined;
  const showingResult = !tutorialOpen && Boolean(directions[choice?.action]);
  promptView.hidden = !tutorialOpen && (!topic || showingResult);
  promptView.classList.toggle("is-measuring", showingResult);
  promptView.inert = showingResult;
  resultView.hidden = !showingResult;
  resultView.toggleAttribute("data-reward-active", showingResult && reward);
  completeView.hidden = tutorialOpen || !feedReady || Boolean(topic);
  feedStatus.hidden = tutorialOpen || feedReady;
  element("deck").toggleAttribute("data-tutorial", tutorialOpen);
  card.setAttribute("aria-labelledby", tutorialOpen ? "tutorial-title" : "topic-title");
  card.setAttribute("aria-describedby", tutorialOpen ? "gesture-instructions" : "lead-meta topic-context gesture-instructions");
  element("tutorial-card").hidden = !tutorialOpen;
  element("tutorial-start").hidden = !tutorialOpen;
  element("topic-actions").hidden = tutorialOpen;
  cover.hidden = tutorialOpen;
  element("lead-meta").hidden = tutorialOpen;
  element("card-content").hidden = tutorialOpen;
  progress.hidden = tutorialOpen || !feedReady;
  renderQuestionPanel(showingResult ? topic : undefined, choice?.answer);

  const current = Math.min(state.position + 1, topics.length);
  element("step-label").textContent = tutorialOpen ? "玩法练习" : (feedReady ? `第 ${current} / ${topics.length} 张` : "知乎热榜");
  const segments = [...progress.children];
  segments.forEach((segment, index) => {
    segment.classList.toggle("is-done", index < state.position);
    segment.classList.toggle("is-current", index === state.position);
  });

  if (tutorialOpen) {
    if (focus) card.focus();
  } else if (!feedReady) {
    if (focus) element("feed-status-title").focus();
  } else if (!topic) {
    element("complete-count").textContent = `本组看了 ${topics.length} 题，${feedSource === "preview" ? "" : "今天"}表态 ${getVoteCount()} 题。`;
    element("complete-note").textContent = feedSource === "preview" ? "已完成演示体验。" : "明天再来看新的热榜议题。";
    if (focus) element("complete-heading").focus();
  } else if (showingResult) {
    renderPrompt(topic, choice.answer);
    renderResult(topic, choice);
    syncResultHeight();
    if (focus) resultHeading.focus();
    if (topic.question.detailPending) hydrateTopic(topic);
  } else {
    renderPrompt(topic);
    if (focus) card.focus();
    if (topic.question.detailPending) hydrateTopic(topic);
  }
}

function presentFeedStatus(title, detail = "", { setup = false, retry = false } = {}) {
  topics = [];
  feedReady = false;
  element("feed-status-title").textContent = title;
  element("feed-status-detail").textContent = detail;
  element("feed-source-note").textContent = title;
  credentialForm.hidden = !setup;
  reloadFeed.hidden = !retry;
  render();
}

async function requestFeed(path, options) {
  const response = await fetch(path, { cache: "no-store", ...options });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    const message = payload?.error?.message || (response.status === 404
      ? "当前地址未运行知乎接入服务。"
      : "暂时读不到知乎热榜，请稍后重试。");
    const error = new Error(message);
    error.code = payload?.error?.code;
    throw error;
  }
  return payload;
}

function acceptFeed(feed) {
  if (!["zhihu", "preview"].includes(feed.source) || !/^\d{4}-\d{2}-\d{2}$/.test(feed.date) || !Array.isArray(feed.topics)) {
    throw new Error("知乎热榜返回了无法读取的数据。");
  }
  const date = new Date(`${feed.date}T12:00:00+08:00`);
  if (Number.isNaN(date.getTime())) throw new Error("知乎热榜返回了无法读取的日期。");
  const usable = new Map();
  for (const topic of feed.topics) {
    const id = String(topic?.id ?? "");
    const question = topic?.question;
    const url = trustedUrl(question?.url);
    if (!/^\d+$/.test(id) || !url || typeof topic.title !== "string" || !topic.title.trim() || usable.has(id)) continue;
    usable.set(id, { ...topic, id, question: { ...question, url, title: question.title || topic.title } });
  }
  if (!usable.size) throw new Error("知乎当前热榜暂未返回可展示的问题。");
  topics = [...usable.values()];
  feedSource = feed.source;
  const isPreview = feedSource === "preview";
  storageKey = isPreview ? "relai-preview-v1" : `relai-live-v2:${feed.date}`;
  state = loadState();
  feedReady = true;
  element("deck-label").textContent = isPreview ? "演示牌组" : "今日牌组";
  element("deck-date").hidden = isPreview;
  element("deck-date").textContent = deckDate.format(date);
  element("feed-source-note").textContent = feed.stale
    ? `展示今天上次取得的知乎热榜。${feed.notice || ""}`
    : (feed.notice || "题目来自今天的知乎热榜。");
  progress.replaceChildren(...topics.map(() => document.createElement("span")));
  render();
}

async function hydrateTopic(topic) {
  if (loadingTopics.has(topic) || topicErrors.has(topic)) return;
  loadingTopics.add(topic);
  try {
    const payload = await requestFeed(`/api/topics/${topic.id}`);
    const updated = payload.topic ?? payload;
    if (String(updated?.id) !== topic.id || !Array.isArray(updated.question?.answers)) {
      throw new Error("知乎返回了无法读取的回答。");
    }
    if (!topics.includes(topic)) return;
    const { answers, answersNote, answerErrors, image, takeaway, commentEvidence } = updated.question;
    Object.assign(topic.question, { answers, answersNote, answerErrors, image, takeaway, commentEvidence, detailPending: false });
  } catch (error) {
    topicErrors.set(topic, error.message);
  } finally {
    loadingTopics.delete(topic);
    if (getTopic() === topic && !voting) render();
  }
}

async function loadFeed() {
  presentFeedStatus("正在读取今天的知乎热榜");
  try {
    acceptFeed(await requestFeed(previewMode ? "preview-feed.json" : "/api/feed"));
  } catch (error) {
    if (error.code === "credential_required") {
      presentFeedStatus("连接知乎开放平台", "输入此前复制的 Access Secret。本机服务仅在运行期间保留它。", { setup: true });
    } else if (!previewMode && ["quota_exhausted", "quota_unavailable", "rate_limited", "zhihu_unavailable"].includes(error.code)) {
      try {
        acceptFeed(await requestFeed("preview-feed.json"));
      } catch (previewError) {
        presentFeedStatus("暂时无法读取热榜和演示牌组", previewError.message, { retry: true });
      }
    } else {
      presentFeedStatus("暂时无法读取牌组", error.message, { retry: true });
    }
  }
}

function goNext() {
  if (!getTopic() || voting || tutorialOpen) return;

  resetDrag();
  state.position = getNextPosition();
  saveState();
  render({ focus: true });
  animateEntry(getTopic() ? promptView : completeView);
}

function getRotation(distance) {
  return Math.max(-16, Math.min(16, distance / 13));
}

function setDirection(direction, strength, ready) {
  cardStack.dataset.direction = direction;
  cardStack.style.setProperty("--drag-progress", strength);
  cardStack.toggleAttribute("data-ready", ready);
}

function clearDirection() {
  clearTimeout(reboundTimer);
  reboundTimer = undefined;
  delete cardStack.dataset.direction;
  delete cardStack.dataset.ready;
  delete cardStack.dataset.committing;
  cardStack.style.removeProperty("--drag-progress");
}

function stopTracking() {
  if (dragFrame !== undefined) cancelAnimationFrame(dragFrame);
  dragFrame = undefined;
  const pointerId = gesture?.id;
  gesture = undefined;
  card.classList.remove("is-dragging");
  if (pointerId !== undefined && card.hasPointerCapture(pointerId)) card.releasePointerCapture(pointerId);
}

function resetDrag(withMotion = false) {
  const shouldRebound = withMotion && gesture?.dragging && !reducedMotion.matches && cardStack.dataset.direction;
  stopTracking();
  card.style.removeProperty("--drag-x");
  card.style.removeProperty("--drag-y");
  card.style.removeProperty("--drag-rotation");

  if (shouldRebound) {
    cardStack.style.setProperty("--drag-progress", 0);
    delete cardStack.dataset.ready;
    reboundTimer = setTimeout(clearDirection, 260);
  } else {
    clearDirection();
  }
}

function getDragDirection(dx, dy) {
  if (dy <= -8 && -dy >= Math.abs(dx) * 1.2) return "skip";
  if (!tutorialOpen && !card.hasAttribute("data-answer-ready")) return undefined;
  if (Math.abs(dx) >= 8 && Math.abs(dx) >= Math.abs(dy) * 1.2) return dx < 0 ? "agree" : "disagree";
  return undefined;
}

function getDragPose(direction, dx, dy) {
  return direction === "skip"
    ? { x: dx * .2, y: dy, rotation: 0 }
    : { x: dx, y: dy * .2, rotation: getRotation(dx) };
}

function getGestureDistance(direction, dx, dy) {
  return direction === "skip" ? -dy : Math.abs(dx);
}

function drawDrag() {
  dragFrame = undefined;
  const { dx, dy, thresholds } = gesture;
  const direction = getDragDirection(dx, dy);
  const pose = getDragPose(direction, dx, dy);
  if (!reducedMotion.matches) {
    card.style.setProperty("--drag-x", `${pose.x}px`);
    card.style.setProperty("--drag-y", `${pose.y}px`);
    card.style.setProperty("--drag-rotation", `${pose.rotation}deg`);
  }

  if (!direction) {
    clearDirection();
    return;
  }

  const distance = getGestureDistance(direction, dx, dy);
  const threshold = direction === "skip" ? thresholds.vertical : thresholds.horizontal;
  const strength = Math.min(1, .38 + .62 * distance / threshold);
  setDirection(direction, strength, distance >= threshold);
}

function animateEntry(view) {
  if (!view || reducedMotion.matches || typeof view.animate !== "function") return;
  view.animate([
    { transform: "translateY(10px)", opacity: .25 },
    { transform: "translateY(0)", opacity: 1 }
  ], { duration: 210, easing: "cubic-bezier(.16, 1, .3, 1)" });
}

function animateExit(direction, dx, dy) {
  if (reducedMotion.matches || typeof card.animate !== "function") return undefined;

  const pose = getDragPose(direction, dx, dy);
  const start = { transform: `translate3d(${pose.x}px, ${pose.y}px, 0) rotate(${pose.rotation}deg)`, opacity: 1 };
  const sign = direction === "agree" ? -1 : 1;
  const destination = (card.offsetWidth + 40) * sign;
  const frames = direction === "skip"
    ? [start, { transform: `translate3d(${pose.x}px, ${-card.offsetHeight - 28}px, 0)`, opacity: 0 }]
    : [
      start,
      { transform: `translate3d(${destination * .86}px, -8px, 0) rotate(${sign * 14}deg)`, opacity: .93, offset: .76 },
      { transform: `translate3d(${destination}px, -15px, 0) rotate(${sign * 17}deg)`, opacity: 0 }
    ];
  return card.animate(frames, { duration: 280, easing: "cubic-bezier(.25, .72, .3, 1)", fill: "forwards" });
}

async function submitGesture(direction, dx = 0, dy = 0) {
  const topic = getTopic();
  const practice = tutorialOpen;
  const skip = direction === "skip";
  const vote = !practice && !skip;
  if (voting || (!practice && (!topic || state.choices[topic.id]))) return;
  const answer = vote && leadAnswer(topic);
  if (vote && !answer) {
    announcement.textContent = "这道题暂未取得可表态的回答，可以上滑跳过。";
    return;
  }

  clearTimeout(reboundTimer);
  stopTracking();
  voting = true;
  if (!practice) {
    state.choices[topic.id] = skip ? { action: "skipped" } : { action: direction, answer };
    if (skip) {
      state.position = getNextPosition();
      announcement.textContent = "已跳过该议题";
    }
    saveState();
  }
  setDirection(direction, 1, true);
  if (vote) cardStack.dataset.committing = "";

  let exit;
  try {
    exit = animateExit(direction, dx, dy);
    await exit?.finished;
  } catch (error) {
    if (error.name !== "AbortError") console.warn("Card exit animation could not finish", error);
  }

  if (practice) finishTutorial();
  render({ focus: true, reward: vote });
  exit?.cancel();
  resetDrag();
  voting = false;
  animateEntry([promptView, resultView, completeView, feedStatus].find((view) => !view.hidden));
}

card.addEventListener("pointerdown", (event) => {
  if (voting || gesture || !event.isPrimary || event.button !== 0) return;
  clearDirection();
  gesture = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    thresholds: {
      horizontal: Math.min(card.offsetWidth * .24, 100),
      vertical: Math.min(card.offsetHeight * .23, 94)
    }
  };
});

window.addEventListener("pointermove", (event) => {
  if (gesture?.id !== event.pointerId || voting) return;
  if (event.pointerType === "mouse" && event.buttons === 0) {
    resetDrag(true);
    return;
  }

  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.dragging) {
    if (dy > 12 && dy > Math.abs(dx) * 1.1) {
      resetDrag();
      return;
    }
    if (!getDragDirection(dx, dy)) return;
    gesture.dragging = true;
    card.setPointerCapture(event.pointerId);
    card.classList.add("is-dragging");
  }

  gesture.dx = dx;
  gesture.dy = dy;
  if (dragFrame === undefined) dragFrame = requestAnimationFrame(drawDrag);
});

window.addEventListener("pointerup", (event) => {
  if (gesture?.id !== event.pointerId) return;

  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  const direction = getDragDirection(dx, dy);
  const threshold = direction === "skip" ? gesture.thresholds.vertical : gesture.thresholds.horizontal;
  const accepted = gesture.dragging && direction && getGestureDistance(direction, dx, dy) >= threshold;
  if (accepted) {
    submitGesture(direction, dx, dy);
  } else {
    resetDrag(true);
  }
});

window.addEventListener("pointercancel", (event) => {
  if (gesture?.id === event.pointerId) resetDrag(true);
});
card.addEventListener("lostpointercapture", (event) => {
  // Touch starts with implicit capture on the child under the finger.
  if (event.target === card && gesture?.id === event.pointerId) resetDrag(true);
});
window.addEventListener("blur", () => {
  if (gesture) resetDrag(true);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && gesture) {
    event.preventDefault();
    resetDrag(true);
    announcement.textContent = "已取消这次拖动";
    return;
  }
  if (promptView.hidden || voting || gesture || event.repeat || event.defaultPrevented) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!Object.hasOwn(keyActions, event.key)) return;
  const action = keyActions[event.key];
  if (event.target.closest?.("a, button, input, textarea, select, summary, [contenteditable], [role=slider]")) return;
  if (action === "skip" && !card.contains(document.activeElement)) return;

  event.preventDefault();
  submitGesture(action);
});

element("skip-topic").addEventListener("click", () => submitGesture("skip"));
element("next-topic").addEventListener("click", goNext);
element("show-tutorial").addEventListener("click", () => {
  if (voting) return;
  resetDrag();
  tutorialOpen = true;
  render({ focus: true });
});
element("tutorial-start").addEventListener("click", () => {
  if (voting) return;
  resetDrag();
  finishTutorial();
  render({ focus: true });
});
element("undo-vote").addEventListener("click", () => {
  const topic = getTopic();
  if (!topic) return;

  delete state.choices[topic.id];
  saveState();
  announcement.textContent = "已撤回该议题的投票";
  render({ focus: true });
  animateEntry(promptView);
});

element("restart-deck").addEventListener("click", () => {
  if (!feedReady) return;
  state = { position: 0, choices: {} };
  saveState();
  announcement.textContent = "已重新开始今日牌组";
  render({ focus: true });
  animateEntry(promptView);
});

retryTopic.addEventListener("click", () => {
  const topic = getTopic();
  if (!topic) return;
  topicErrors.delete(topic);
  render();
});

credentialForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (connecting) return;
  const input = element("zhihu-secret");
  const button = element("connect-feed");
  const detail = element("feed-status-detail");
  const accessSecret = input.value.trim();
  if (!accessSecret) return;
  input.value = "";
  input.disabled = true;
  button.disabled = true;
  connecting = true;
  detail.textContent = "正在验证知乎账号并读取热榜…";
  try {
    acceptFeed(await requestFeed("/api/session/credential", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessSecret })
    }));
    if (!tutorialOpen) card.focus();
  } catch (error) {
    detail.textContent = error.message;
  } finally {
    input.disabled = false;
    button.disabled = false;
    connecting = false;
  }
});
reloadFeed.addEventListener("click", loadFeed);

element("deck-date").textContent = deckDate.format(new Date());
bindImageVisibility(coverPhoto, [coverCaption]);
bindImageVisibility(questionImage, [questionImageLink]);
new ResizeObserver(syncResultHeight).observe(card);
loadFeed();
