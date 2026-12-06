"use strict";

const themes = [
  { id: "editorial", key: "A", label: "奶油杂志", description: "暖色纸面和衬线标题，让议题像一篇值得读的杂志短文。" },
  { id: "newsroom", key: "B", label: "新闻速读", description: "大字标题有明确层级，先看观点，再扫背景。" },
  { id: "deck", key: "C", label: "撞色卡组", description: "亮色、圆角和叠牌，让翻到下一张的动作更有反馈。" },
  { id: "focus", key: "D", label: "暗场聚焦", description: "照片铺满卡面，标题落在暗部，首屏只聚焦一件事。" },
  { id: "forum", key: "E", label: "社区讨论", description: "紧凑文字、边角缩略图和明确出处，像在社区里读一条讨论。" }
];

const topics = [
  {
    id: "dishwasher",
    category: "家居消费",
    title: "按我家的情况，洗碗机值得买",
    summary: "想想家里几口人、一周做几顿饭，以及厨房是自家的还是租来的。",
    image: "../prototype/assets/dishwasher.jpg",
    source: "https://www.zhihu.com/pin/2111137503365408360",
    sourceLabel: "知乎原帖",
    agree: 812,
    against: 435,
    evidence: [
      { side: "agree", title: "买了以后，后悔没早买", summary: "作者回顾租房时多在周末下厨的经历，入手后减少了手洗负担。", url: "https://zhuanlan.zhihu.com/p/264811352" },
      { side: "against", title: "机器到家，后来却用得很少", summary: "这位用户碰到预清理、摆放和容量问题，机器一度少用。", url: "https://www.zhihu.com/question/438924211/answer/2646131643" }
    ],
    contexts: [
      { label: "租住 · 周末做饭", summary: "可以先看回顾租住和周末下厨的亲历文章。原文未说明家庭人数。", side: "agree" },
      { label: "在意摆放与清理", summary: "可以先看讨论摆放、预清理和尺寸限制的回答。实际使用取决于餐具和机器。", side: "against" }
    ]
  },
  {
    id: "late-trains",
    category: "城市出行",
    title: "周末夜间，地铁末班应该晚一小时",
    summary: "以客流量较大的线路为例，考虑周五、周六的回家需求与夜间检修。",
    image: "../prototype/assets/metro.jpg",
    source: "https://www.zhihu.com/en/answer/659040359",
    sourceLabel: "知乎相关讨论",
    agree: 591,
    against: 358,
    evidence: [
      { side: "agree", title: "部分线路已有周末延时实践", summary: "上海地铁曾在数条线路加开周末晚间班次，可从客流较大的线路试行。", url: "https://jtw.sh.gov.cn/jyjabljg/20181107/0010-26849.html" },
      { side: "against", title: "延时占用夜间检修时间", summary: "知乎答主从人员成本、夜间施工和车辆检修讨论延长运营为何困难。", url: "https://www.zhihu.com/en/answer/659040359" }
    ],
    contexts: [
      { label: "周末经常晚归", summary: "可以先看周末延时的既有实践，重点关注常坐线路和换乘衔接。", side: "agree" },
      { label: "关心维护和成本", summary: "可以先看运营成本和夜间检修的解释，再判断哪些线路适合延时。", side: "against" }
    ]
  }
];

const modeIcons = { swipe: "↔", tap: "✓", slider: "≋", duel: "◫", context: "◇" };
const modes = window.voteInteractions.modes;
const number = new Intl.NumberFormat("zh-CN");
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
const get = (id) => document.getElementById(id);
const phone = get("phone-preview");
const stage = get("card-stage");
const card = stage.querySelector(".topic-card");
const slot = get("interaction-slot");
const result = get("result-card");
const resultHeading = get("result-heading");
const overview = get("overview");

let { theme, mode } = readSelection();
let topicIndex = 0;
let vote;
let unmount = () => {};

function readSelection() {
  const selection = new URLSearchParams(location.hash.slice(1));
  return {
    theme: themes.find((option) => option.id === selection.get("theme")) ?? themes[0],
    mode: modes.find((option) => option.id === selection.get("mode")) ?? modes[0]
  };
}

function updateSelection() {
  phone.dataset.theme = theme.id;
  phone.dataset.mode = mode.id;
  get("theme-description").textContent = theme.description;
  get("selection-label").textContent = `${theme.key} ${theme.label} × ${modes.indexOf(mode) + 1} ${mode.label}`;
  get("copy-status").textContent = "";
  for (const button of document.querySelectorAll("button[data-theme-option]")) {
    button.setAttribute("aria-pressed", String(button.dataset.themeOption === theme.id));
  }
  for (const button of get("mode-options").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.modeOption === mode.id));
  }
}

function select({ theme: nextTheme = theme, mode: nextMode = mode }) {
  const changedMode = nextMode !== mode;
  theme = nextTheme;
  mode = nextMode;
  const selection = new URLSearchParams({ theme: theme.id, mode: mode.id });
  const hash = `#${selection}`;
  if (location.hash !== hash) history.replaceState(null, "", hash);
  updateSelection();
  if (changedMode) showTopic(0);
}

function makeThemeButton(option) {
  const button = document.createElement("button");
  button.className = "theme-button";
  button.type = "button";
  button.dataset.themeOption = option.id;
  const thumbnail = document.createElement("span");
  thumbnail.className = "mini-preview";
  thumbnail.dataset.theme = option.id;
  thumbnail.setAttribute("aria-hidden", "true");
  thumbnail.innerHTML = '<span class="mini-brand"></span><img class="mini-photo" alt=""><span class="mini-lines"><i></i><i></i></span><span class="mini-actions"><i></i><i></i></span>';
  thumbnail.querySelector("img").src = topics[0].image;
  const label = document.createElement("span");
  label.className = "option-name";
  const key = document.createElement("span");
  key.className = "option-key";
  key.textContent = option.key;
  label.append(key, option.label);
  button.append(thumbnail, label);
  button.addEventListener("click", () => select({ theme: option }));
  return button;
}

function makeModeButton(option) {
  const button = document.createElement("button");
  button.className = "mode-button";
  button.type = "button";
  button.dataset.modeOption = option.id;
  const icon = document.createElement("span");
  icon.className = "mode-icon";
  icon.textContent = modeIcons[option.id];
  icon.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.className = "mode-name";
  label.textContent = option.label;
  const description = document.createElement("span");
  description.className = "mode-description";
  description.textContent = option.description;
  const mark = document.createElement("span");
  mark.className = "mode-mark";
  mark.setAttribute("aria-hidden", "true");
  button.append(icon, label, description, mark);
  button.addEventListener("click", () => select({ mode: option }));
  return button;
}

function setTopic(target, topic) {
  target.querySelector(".topic-media img").src = topic.image;
  target.querySelector(".topic-kicker").textContent = `${topic.category} · 示例议题`;
  target.querySelector(".topic-title").textContent = topic.title;
  target.querySelector(".topic-summary").textContent = topic.summary;
  const link = target.querySelector(".source-link");
  link.href = topic.source;
  link.firstChild.textContent = `${topic.sourceLabel} `;
}

function setProgress(target, position) {
  const segments = topics.map((_, index) => {
    const segment = document.createElement("span");
    segment.classList.toggle("is-current", index === position);
    segment.classList.toggle("is-done", index < position);
    return segment;
  });
  target.replaceChildren(...segments);
}

function showTopic(index, moveFocus = false) {
  unmount();
  topicIndex = index;
  vote = undefined;
  const topic = topics[topicIndex];
  setTopic(card, topic);
  get("step-count").textContent = `${topicIndex + 1} / ${topics.length}`;
  setProgress(get("progress-track"), topicIndex);
  result.hidden = true;
  stage.hidden = false;
  slot.hidden = false;
  get("skip-topic").hidden = false;
  get("skip-topic").firstChild.textContent = topicIndex === topics.length - 1 ? "回到首题 " : "跳过这题 ";
  unmount = window.voteInteractions.mount({ id: mode.id, slot, card, topic, onVote: showResult });
  if (moveFocus) get("topic-title").focus();
}

function showResult(choice) {
  if (vote || (choice !== "agree" && choice !== "against")) return;
  vote = choice;
  const topic = topics[topicIndex];
  const agree = topic.agree + Number(choice === "agree");
  const against = topic.against + Number(choice === "against");
  const total = agree + against;
  const percent = Math.round(agree / total * 100);
  const count = document.createElement("strong");
  count.textContent = number.format(topic[choice]);
  resultHeading.replaceChildren(count, " 人和你想法一样");
  get("result-kicker").textContent = `演示样本 · 你选了${choice === "agree" ? "赞同" : "反对"}`;
  get("result-note").textContent = `共 ${number.format(total)} 票，含你的投票。`;
  get("agree-bar").style.flexBasis = `${percent}%`;
  const labels = [`赞同 ${percent}%`, `反对 ${100 - percent}%`].map((label) => {
    const span = document.createElement("span");
    span.textContent = label;
    return span;
  });
  get("result-labels").replaceChildren(...labels);
  const original = get("result-source");
  original.href = topic.source;
  original.firstChild.textContent = `${topic.sourceLabel} `;
  const sources = topic.evidence.map((source) => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = source.title;
    item.append(link);
    return item;
  });
  get("result-sources").replaceChildren(...sources);
  get("result-evidence").open = false;
  get("next-topic").firstChild.textContent = topicIndex === topics.length - 1 ? "回到首题 " : "下一张 ";
  unmount();
  stage.hidden = true;
  slot.hidden = true;
  get("skip-topic").hidden = true;
  result.dataset.vote = choice;
  result.hidden = false;
  resultHeading.focus();
}

function showNext() {
  showTopic((topicIndex + 1) % topics.length, true);
}

function showOverview() {
  const tiles = themes.map((option) => {
    const tile = document.createElement("article");
    tile.className = "overview-cell";
    const sample = document.createElement("div");
    sample.className = "preview";
    sample.dataset.theme = option.id;
    sample.inert = true;
    const sampleHeader = phone.querySelector(".phone-header").cloneNode(true);
    const sampleProgress = phone.querySelector(".phone-progress").cloneNode(true);
    const sampleStage = stage.cloneNode(true);
    sampleStage.hidden = false;
    sample.append(sampleHeader, sampleProgress, sampleStage);
    sample.querySelectorAll("[id], [aria-labelledby]").forEach((element) => {
      element.removeAttribute("id");
      element.removeAttribute("aria-labelledby");
    });
    sampleProgress.querySelector(".progress-caption span:nth-child(2)").textContent = `1 / ${topics.length}`;
    setProgress(sampleProgress.querySelector(".progress-track"), 0);
    setTopic(sampleStage, topics[0]);
    const button = document.createElement("button");
    button.className = "copy-button";
    button.type = "button";
    button.dataset.themeOption = option.id;
    button.textContent = `${option.key} ${option.label}`;
    button.setAttribute("aria-pressed", String(option === theme));
    button.addEventListener("click", () => {
      select({ theme: option });
      overview.close();
    });
    tile.append(button, sample);
    return tile;
  });
  get("overview-grid").replaceChildren(...tiles);
  overview.showModal();
}

async function copySelection() {
  const label = get("selection-label").textContent;
  try {
    await navigator.clipboard.writeText(label);
    get("copy-status").textContent = `已复制 ${label}`;
  } catch {
    get("copy-status").textContent = `可以直接告诉我「${label}」。`;
  }
}

get("theme-options").replaceChildren(...themes.map(makeThemeButton));
get("mode-options").replaceChildren(...modes.map(makeModeButton));
get("show-overview").addEventListener("click", showOverview);
get("copy-selection").addEventListener("click", copySelection);
for (const button of document.querySelectorAll("[data-jump]")) {
  button.addEventListener("click", () => {
    get("live-preview").scrollIntoView({ behavior: motion.matches ? "instant" : "smooth" });
    get("preview-heading").focus({ preventScroll: true });
  });
}
get("reset-preview").addEventListener("click", () => showTopic(0, true));
get("revote").addEventListener("click", () => showTopic(topicIndex, true));
get("next-topic").addEventListener("click", showNext);
get("skip-topic").addEventListener("click", showNext);
window.addEventListener("hashchange", () => {
  const selection = readSelection();
  const changedMode = selection.mode !== mode;
  ({ theme, mode } = selection);
  updateSelection();
  if (changedMode) showTopic(0);
});
updateSelection();
showTopic(0);
