(() => {
  const modes = [
    { id: 'swipe', label: '左右划卡', description: '把议题卡往左或往右拖，松手完成表态。' },
    { id: 'tap', label: '一键快投', description: '轻点一行直接表态，操作路径最短。' },
    { id: 'slider', label: '刻度表态', description: '先选倾向和强度，再确认这一票。' },
    { id: 'duel', label: '双边对照', description: '先看两边的依据，再投更认同的一边。' },
    { id: 'context', label: '先选情境', description: '从自己的实际情况出发，看相应资料后再表态。' },
  ];

  const stanceLabels = { against: '反对', agree: '赞同' };
  const fallbackTopic = {
    evidence: [
      { side: 'against', title: '买了以后用得少', summary: '摆放、清理残渣和机器容量都影响使用频率。', url: 'https://www.zhihu.com/question/438924211/answer/2646131643' },
      { side: 'agree', title: '买了才觉得值', summary: '主要在周末做饭的作者，买后减轻了手洗餐具的负担。', url: 'https://zhuanlan.zhihu.com/p/264811352' },
    ],
    contexts: [
      { label: '租住 · 周末做饭', summary: '先看租住期间如何安装和使用，再判断对你是否方便。', side: 'agree' },
      { label: '在意摆放与清理', summary: '先权衡餐具尺寸、摆放方式和预清理的时间。', side: 'against' },
    ],
  };

  function votePair(left, right) {
    return `
      <div class="mode-pair" role="group" aria-label="选择立场">
        <button type="button" class="mode-button mode-against" data-vote-choice="against">${left}</button>
        <button type="button" class="mode-button mode-agree" data-vote-choice="agree">${right}</button>
      </div>`;
  }

  function linkToEvidence(anchor, item) {
    anchor.hidden = !item?.url;
    if (!item?.url) {
      anchor.removeAttribute('href');
      return;
    }

    anchor.href = item.url;
    const isZhihu = /(^|\.)zhihu\.com$/i.test(anchor.hostname);
    const label = isZhihu ? '知乎原文' : '来源原文';
    anchor.firstChild.textContent = `读${label} `;
    anchor.setAttribute('aria-label', `${label}：${item.title}（在新标签页打开）`);
  }

  function mountSwipe({ slot, card, onVote, listen }) {
    slot.innerHTML = `
      <p class="mode-hint">拖动卡片，或点击选择</p>
      ${votePair('<span aria-hidden="true">←</span> 反对', '赞同 <span aria-hidden="true">→</span>')}`;

    const feedback = document.createElement('span');
    feedback.className = 'mode-swipe-feedback';
    feedback.setAttribute('aria-hidden', 'true');
    card.dataset.swipeReady = '';
    card.append(feedback);

    let gesture;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

    function resetGesture() {
      const pointerId = gesture?.pointerId;
      gesture = undefined;
      delete card.dataset.swipeDragging;
      delete card.dataset.swipeDirection;
      card.style.removeProperty('--swipe-x');
      card.style.removeProperty('--swipe-rotate');
      if (pointerId !== undefined && card.hasPointerCapture(pointerId)) {
        card.releasePointerCapture(pointerId);
      }
    }

    listen(card, 'pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0 || event.target.closest('a, button, input')) return;

      gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false };
    });

    listen(card, 'pointermove', (event) => {
      if (gesture?.pointerId !== event.pointerId) return;

      const x = event.clientX - gesture.x;
      const y = event.clientY - gesture.y;
      if (!gesture.active) {
        if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) {
          resetGesture();
          return;
        }
        if (Math.abs(x) < 9) return;

        gesture.active = true;
        card.setPointerCapture(event.pointerId);
        card.dataset.swipeDragging = '';
      }

      if (!reducedMotion.matches) {
        const offset = Math.sign(x) * Math.min(Math.abs(x), card.clientWidth * .42);
        const rotation = Math.max(-10, Math.min(10, x / 13));
        card.style.setProperty('--swipe-x', `${offset}px`);
        card.style.setProperty('--swipe-rotate', `${rotation}deg`);
      }

      const side = x < 0 ? 'against' : 'agree';
      card.dataset.swipeDirection = side;
      feedback.textContent = stanceLabels[side];
    });

    listen(card, 'pointerup', (event) => {
      if (gesture?.pointerId !== event.pointerId) return;

      const x = event.clientX - gesture.x;
      const y = event.clientY - gesture.y;
      const threshold = Math.min(88, card.clientWidth * .22);
      const shouldVote = gesture.active && Math.abs(x) >= threshold && Math.abs(x) > Math.abs(y) * 1.1;
      resetGesture();
      if (shouldVote) onVote(x < 0 ? 'against' : 'agree');
    });

    listen(card, 'pointercancel', resetGesture);
    listen(card, 'lostpointercapture', (event) => {
      // Touch may move implicit capture from a child to the card mid-gesture.
      if (event.target === card) resetGesture();
    });
    listen(card, 'pointerleave', () => {
      if (gesture && !gesture.active) resetGesture();
    });
    listen(card, 'dragstart', (event) => {
      if (gesture) event.preventDefault();
    });

    return () => {
      resetGesture();
      delete card.dataset.swipeReady;
      feedback.remove();
    };
  }

  function mountTap({ slot }) {
    slot.innerHTML = `
      <div class="mode-tap-list" role="group" aria-label="点一下选择立场">
        <button type="button" class="mode-option" data-vote-choice="agree">
          <span class="mode-option-mark" aria-hidden="true">+</span>
          <strong>我赞同</strong><span class="mode-option-next" aria-hidden="true">→</span>
        </button>
        <button type="button" class="mode-option" data-vote-choice="against">
          <span class="mode-option-mark" aria-hidden="true">−</span>
          <strong>我反对</strong><span class="mode-option-next" aria-hidden="true">→</span>
        </button>
      </div>`;
  }

  function mountSlider({ slot, onVote, listen }) {
    slot.innerHTML = `
      <div class="mode-scale">
        <label class="mode-scale-control">
          <span class="mode-field-title">我的倾向</span>
          <input type="range" min="-2" max="2" value="0" step="1">
        </label>
        <div class="mode-scale-labels" aria-hidden="true"><span>反对</span><span>待定</span><span>赞同</span></div>
        <output class="mode-scale-status" aria-live="polite"></output>
        <button type="button" class="mode-button mode-agree mode-confirm">确认表态</button>
      </div>`;

    const range = slot.querySelector('input');
    const status = slot.querySelector('output');
    const confirm = slot.querySelector('.mode-confirm');
    const scale = ['强烈反对', '偏反对', '待定', '偏赞同', '强烈赞同'];

    function update() {
      const value = Number(range.value);
      const label = scale[value + 2];
      range.setAttribute('aria-valuetext', label);
      status.textContent = value === 0 ? '移动刻度后可以确认' : label;
      confirm.disabled = value === 0;
      confirm.textContent = value === 0 ? '确认表态' : `确认${value < 0 ? '反对' : '赞同'}`;
    }

    listen(range, 'input', update);
    listen(confirm, 'click', () => {
      const value = Number(range.value);
      if (value !== 0) onVote(value < 0 ? 'against' : 'agree');
    });
    update();
  }

  function mountDuel({ slot, topic, onVote, listen }) {
    slot.innerHTML = `
      <div class="mode-duel">
        <p class="mode-field-title">先看两边怎么说</p>
        <div class="mode-duel-picks" role="group" aria-label="选择要看的观点"></div>
        <div class="mode-evidence" hidden>
          <p class="mode-evidence-summary" role="status"></p>
          <a target="_blank" rel="noopener noreferrer">读知乎原文 <span aria-hidden="true">↗</span></a>
        </div>
        <button type="button" class="mode-button mode-duel-vote" hidden></button>
      </div>`;

    const picks = slot.querySelector('.mode-duel-picks');
    const panel = slot.querySelector('.mode-evidence');
    const detail = panel.querySelector('p');
    const source = panel.querySelector('a');
    const vote = slot.querySelector('.mode-duel-vote');
    let selected;

    const entries = [...topic.evidence].sort((first, second) => Number(first.side === 'agree') - Number(second.side === 'agree'));
    const buttons = entries.map((item) => {
      const button = document.createElement('button');
      const stance = document.createElement('span');
      const title = document.createElement('strong');
      button.type = 'button';
      button.className = 'mode-duel-pick';
      button.dataset.side = item.side;
      button.setAttribute('aria-pressed', 'false');
      stance.textContent = `${stanceLabels[item.side]}侧`;
      title.textContent = item.title;
      button.append(stance, title);
      picks.append(button);
      listen(button, 'click', () => {
        selected = item;
        for (const choice of buttons) choice.setAttribute('aria-pressed', String(choice === button));
        detail.textContent = item.summary;
        linkToEvidence(source, item);
        panel.hidden = false;
        vote.hidden = false;
        vote.classList.toggle('mode-agree', item.side === 'agree');
        vote.classList.toggle('mode-against', item.side === 'against');
        vote.textContent = `更认同${stanceLabels[item.side]}侧，提交我的票`;
      });
      return button;
    });

    listen(vote, 'click', () => {
      if (selected) onVote(selected.side);
    });
  }

  function mountContext({ slot, topic, listen }) {
    slot.innerHTML = `
      <div class="mode-context">
        <p class="mode-field-title">哪种情况和你更像？</p>
        <div class="mode-context-picks" role="group" aria-label="选择与你相近的情况"></div>
        <div class="mode-context-detail" hidden>
          <div class="mode-evidence">
            <p class="mode-evidence-summary" role="status"></p>
            <a target="_blank" rel="noopener noreferrer">读知乎原文 <span aria-hidden="true">↗</span></a>
          </div>
          ${votePair('我反对', '我赞同')}
        </div>
      </div>`;

    const picks = slot.querySelector('.mode-context-picks');
    const panel = slot.querySelector('.mode-context-detail');
    const summary = panel.querySelector('p');
    const source = panel.querySelector('a');
    const buttons = topic.contexts.map((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mode-context-pick';
      button.setAttribute('aria-pressed', 'false');
      button.textContent = item.label;
      picks.append(button);
      listen(button, 'click', () => {
        for (const choice of buttons) choice.setAttribute('aria-pressed', String(choice === button));
        summary.textContent = item.summary;
        linkToEvidence(source, topic.evidence.find(({ side }) => side === item.side));
        panel.hidden = false;
      });
      return button;
    });
  }

  const renderMode = { swipe: mountSwipe, tap: mountTap, slider: mountSlider, duel: mountDuel, context: mountContext };

  function mount({ id, slot, card, topic, onVote }) {
    const controller = new AbortController();
    const listen = (element, type, handler) => element.addEventListener(type, handler, { signal: controller.signal });
    const render = renderMode[id] || mountSwipe;
    const content = {
      evidence: topic?.evidence?.length ? topic.evidence : fallbackTopic.evidence,
      contexts: topic?.contexts?.length ? topic.contexts : fallbackTopic.contexts,
    };
    const cleanup = render({ slot, card, topic: content, listen, onVote });

    for (const button of slot.querySelectorAll('[data-vote-choice]')) {
      listen(button, 'click', () => onVote(button.dataset.voteChoice));
    }

    return () => {
      controller.abort();
      cleanup?.();
    };
  }

  window.voteInteractions = { modes, mount };
})();
