package app.floatphone.shell

/**
 * 问卷入口页的「开始/重新测试」点击脚本。
 * 单独先跑一遍：如果按钮会跳转，导航会销毁注入的完整脚本，所以必须等新页面加载后再注入。
 * 已经有选项元素的页面不动，避免把「下一步」当成开始按钮。
 */
internal val SURVEY_START_JS = """
(function () {
  try {
    var option = document.querySelector('input[type=radio],input[type=checkbox],button.opt,[class*=option],[class*=choice]');
    if (option) return false;
    var re = /开始测试|开始答题|重新测试|再测一次|重新测|重测|重新开始|开始|进入|继续|下一步/;
    var els = Array.prototype.slice.call(document.querySelectorAll('button,a,[role=button]'));
    for (var i = 0; i < els.length; i += 1) {
      var el = els[i];
      var text = String(el.innerText || el.textContent || '').trim();
      if (text.length < 40 && re.test(text.replace(/\s+/g, ''))) {
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
      }
    }
    return false;
  } catch (error) { return false; }
})();
""".trimIndent()

/**
 * 页面跳转后读取结果：最后一题点完可能直接跳结果页，原脚本的 JS 上下文会被销毁。
 * extract 模式从 localStorage 取回之前累积的题目正文，再接上当前结果页正文。
 */
internal val SURVEY_RESULT_JS = """
(function () {
  var mode = __MODE__;
  var prev = '';
  try { prev = localStorage.getItem('__qnExtractText') || ''; } catch (error) { }
  try { localStorage.removeItem('__qnExtractText'); } catch (error) { }
  var questions = [];
  try { questions = JSON.parse(localStorage.getItem('__qnQuestions') || '[]'); } catch (error) { }
  try { localStorage.removeItem('__qnQuestions'); } catch (error) { }
  if (!Array.isArray(questions)) questions = [];
  var body = (document.body && document.body.innerText) || '';
  var text = mode === 'extract' ? (prev + '\n\n[结果页]\n' + body) : body;
  var nameEl = document.querySelector('#charName,.character-name,[class*=result-name],[class*=type-name],[class*=resultName]');
  var descEl = document.querySelector('#charDesc,.character-desc,[class*=result-desc],[class*=resultDesc]');
  var officialName = nameEl ? String(nameEl.innerText || nameEl.textContent || '').trim() : '';
  var officialDescription = descEl ? String(descEl.innerText || descEl.textContent || '').trim() : '';
  if (officialName === '加载中...' || officialName === '加载中…') officialName = '';
  return JSON.stringify({
    ok: true,
    mode: mode,
    url: location.href,
    title: document.title,
    text: text.slice(0, 30000),
    submitted: mode === 'submit',
    pages: 0,
    questions: questions,
    officialName: officialName.slice(0, 200),
    officialDescription: officialDescription.slice(0, 1000)
  });
})();
""".trimIndent()

/**
 * 问卷代答/提取的页面内脚本（由隐式 WebView 注入）。
 * 这里按顺序完成：等页面渲染 → 点“开始测试”→ 逐页收集正文或按答案选择 → 点下一页/提交。
 * 不读取也不上传页面数据；结果通过 window.__qnAgentResult 回给壳。
 */
internal val SURVEY_AGENT_JS = """
(function () {
  var plan = JSON.parse(__PLAN__);
  var mode = __MODE__;
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function norm(value) {
    return String(value || '')
      .replace(/\s+/g, '')
      .replace(/[“”"'‘’（）()【】\[\]：:，,。.、!！?？·\-—_]/g, '')
      .toLowerCase();
  }
  function textOf(el) { return String((el && (el.innerText || el.textContent)) || '').trim(); }
  function visible(el) {
    try {
      var rect = el.getBoundingClientRect();
      var style = getComputedStyle(el);
      return rect.width > 1 && rect.height > 1 && style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0.05;
    } catch (error) { return false; }
  }
  function clickEl(el) {
    try { el.scrollIntoView({ block: 'center' }); el.click(); return true; } catch (error) { return false; }
  }
  function buttonBy(regex) {
    var els = Array.prototype.slice.call(document.querySelectorAll('button,a,[role=button],input[type=button],input[type=submit]'));
    for (var i = 0; i < els.length; i += 1) {
      var el = els[i];
      if (!visible(el) || el.disabled) continue;
      var label = textOf(el);
      if (label.length > 40 || !regex.test(norm(label))) continue;
      return el;
    }
    return null;
  }
  function radioGroups() {
    var inputs = Array.prototype.slice.call(document.querySelectorAll('input[type=radio],input[type=checkbox]')).filter(visible);
    var map = {};
    inputs.forEach(function (input) {
      var name = input.name || ('qn_' + Math.floor(Math.random() * 1e9));
      var label = input.closest('label')
        || (input.id ? document.querySelector('label[for="' + input.id + '"]') : null)
        || input.parentElement;
      var labelText = textOf(label || input);
      if (!labelText) return;
      if (!map[name]) map[name] = { name: name, options: [] };
      map[name].options.push({ input: input, el: label || input, text: labelText });
    });
    return Object.keys(map).map(function (key) {
      var group = map[key];
      if (group.options.length < 2) return null;
      var question = '';
      var container = group.options[0].el;
      for (var i = 0; i < 7 && container; i += 1) {
        if (/question|subject|title|item|problem/i.test(String(container.className || ''))) break;
        container = container.parentElement;
      }
      if (container) question = textOf(container);
      group.options.forEach(function (option) { question = question.split(option.text).join(' '); });
      group.question = question.trim().slice(0, 300);
      return group;
    }).filter(Boolean);
  }
  function optionEls() {
    var selector = 'button.opt,[class*=option],[class*=Option],[class*=choice],[class*=Choice],[class*=answer-item],[class*=answerItem]';
    var all = Array.prototype.slice.call(document.querySelectorAll(selector));
    return all.filter(function (el) {
      if (!visible(el)) return false;
      var label = textOf(el);
      if (!label || label.length > 200) return false;
      if (el.querySelector(selector)) return false;
      return true;
    });
  }
  function sliderGroups() {
    return Array.prototype.slice.call(document.querySelectorAll('input[type=range]')).filter(visible).map(function (input) {
      var min = Number(input.min || 0);
      var max = Number(input.max || 100);
      var stepValue = Number(input.step || 1);
      var step = Number.isFinite(stepValue) && stepValue > 0 ? stepValue : 1;
      var container = input.parentElement;
      for (var i = 0; i < 5 && container && textOf(container).length < 3; i += 1) container = container.parentElement;
      var labels = container ? Array.prototype.slice.call(container.querySelectorAll('label,[class*=label],[class*=scale]')).map(textOf).filter(Boolean) : [];
      var count = labels.length >= 2 && labels.length <= 11
        ? labels.length
        : Math.min(11, Math.max(2, Math.floor((max - min) / step) + 1));
      var values = Array.from({ length: count }, function (_, index) {
        return Math.min(max, min + Math.round(((max - min) * index / (count - 1)) / step) * step);
      });
      var options = labels.length === count
        ? labels
        : values.map(function (value) { return String(value); });
      return { input: input, min: min, max: max, step: step, values: values, options: options, container: container };
    });
  }
  function currentQuestion() {
    var qEl = document.querySelector('#qBody,#qtext,[class*=question-title],[class*=questionText],[class*=question_text],[class*=q-title],.question-title,.q-title');
    var question = qEl ? textOf(qEl) : '';
    var options = optionEls().map(function (el) { return textOf(el); }).filter(function (text) { return Boolean(text); });
    if (options.length < 2) {
      var groups = radioGroups();
      if (groups.length === 1) {
        if (!question) question = groups[0].question;
        options = groups[0].options.map(function (option) { return option.text; }).filter(Boolean);
      }
    }
    if (options.length < 2) {
      var sliders = sliderGroups();
      if (sliders.length === 1) {
        if (!question && sliders[0].container) question = textOf(sliders[0].container).slice(0, 600);
        options = sliders[0].options;
      }
    }
    if (!question || options.length < 2) return null;
    return { question: question.slice(0, 600), options: options.slice(0, 12) };
  }
  async function maybeStart() {
    for (var i = 0; i < 3; i += 1) {
      if (radioGroups().length || optionEls().length || sliderGroups().length) return;
      var start = buttonBy(/开始测试|开始答题|重新测试|再测一次|重新测|重测|重新开始|开始|进入|继续|下一步/);
      if (!start) return;
      clickEl(start);
      await sleep(1300);
    }
  }
  function pickOption(options, wanted) {
    var target = norm(wanted);
    if (!target) return null;
    for (var i = 0; i < options.length; i += 1) {
      if (norm(textOf(options[i])) === target) return options[i];
    }
    for (var j = 0; j < options.length; j += 1) {
      var loose = norm(textOf(options[j]));
      if (loose.indexOf(target) >= 0 || target.indexOf(loose) >= 0) return options[j];
    }
    return null;
  }
  async function extractAll() {
    await maybeStart();
    var pagesText = '';
    var pages = 0;
    var collected = [];
    try { collected = JSON.parse(localStorage.getItem('__qnQuestions') || '[]'); } catch (error) { }
    if (!Array.isArray(collected)) collected = [];
    for (var i = 0; i < 160; i += 1) {
      await sleep(450);
      var beforeText = textOf(document.body);
      pagesText += '\n\n[第' + (i + 1) + '页]\n' + beforeText;
      var current = currentQuestion();
      if (current && !collected.some(function (item) { return item.question === current.question; })) {
        collected.push(current);
      }
      try { localStorage.setItem('__qnExtractText', pagesText); } catch (error) { }
      try { localStorage.setItem('__qnQuestions', JSON.stringify(collected)); } catch (error) { }
      try { window.__qnAgentProgress = JSON.stringify({ mode: 'extract', page: i + 1 }); } catch (error) { }
      var groups = radioGroups();
      if (groups.length) {
        groups.forEach(function (group) {
          try { group.options[0].input.click(); group.options[0].el.click(); } catch (error) { }
        });
      } else {
        var sliders = sliderGroups();
        if (sliders.length) {
          sliders.forEach(function (slider) {
            try {
              slider.input.value = String(slider.min);
              slider.input.dispatchEvent(new Event('input', { bubbles: true }));
              slider.input.dispatchEvent(new Event('change', { bubbles: true }));
            } catch (error) { }
          });
        } else {
          var opts = optionEls();
          if (opts.length) clickEl(opts[0]);
        }
      }
      await sleep(700);
      var next = buttonBy(/下一题|下一页|下一步|继续/);
      if (next) {
        clickEl(next);
        pages += 1;
        await sleep(1050);
        continue;
      }
      // 有些测试点完选项就自动跳到下一题，没有“下一题”按钮。
      var afterText = textOf(document.body);
      if (afterText !== beforeText && (radioGroups().length || optionEls().length || sliderGroups().length)) {
        pages += 1;
        await sleep(500);
        continue;
      }
      break;
    }
    try { localStorage.removeItem('__qnExtractText'); } catch (error) { }
    try { localStorage.removeItem('__qnQuestions'); } catch (error) { }
    return { ok: true, mode: 'extract', url: location.href, title: document.title, text: pagesText.slice(0, 30000), pages: pages + 1, questions: collected };
  }
  async function submitAll() {
    await maybeStart();
    var items = plan.map(function (item) { return { q: String(item.q || ''), o: String(item.o || ''), used: false }; });
    var submitted = false;
    var pages = 0;
    for (var i = 0; i < 180; i += 1) {
      var beforeText = textOf(document.body);
      var groups = radioGroups();
      if (groups.length) {
        groups.forEach(function (group) {
          var item = null;
          for (var j = 0; j < items.length; j += 1) {
            if (!items[j].used && group.question && norm(group.question).indexOf(norm(items[j].q)) >= 0) { item = items[j]; break; }
          }
          if (!item) { for (var k = 0; k < items.length; k += 1) { if (!items[k].used) { item = items[k]; break; } } }
          if (!item) return;
          item.used = true;
          var picked = pickOption(group.options, item.o);
          if (picked) { try { picked.input.click(); picked.el.click(); } catch (error) { } }
        });
      } else {
        var nextItem = null;
        for (var m = 0; m < items.length; m += 1) { if (!items[m].used) { nextItem = items[m]; break; } }
        if (nextItem) {
          nextItem.used = true;
          var sliders = sliderGroups();
          if (sliders.length) {
            sliders.forEach(function (slider) {
              var pickedIndex = slider.options.findIndex(function (label) { return norm(label) === norm(nextItem.o); });
              if (pickedIndex < 0) pickedIndex = 0;
              var value = slider.values[pickedIndex] == null ? slider.min : slider.values[pickedIndex];
              try {
                slider.input.value = String(value);
                slider.input.dispatchEvent(new Event('input', { bubbles: true }));
                slider.input.dispatchEvent(new Event('change', { bubbles: true }));
              } catch (error) { }
            });
          } else {
            var option = pickOption(optionEls(), nextItem.o);
            if (option) clickEl(option);
          }
        }
      }
      await sleep(700);
      var remaining = items.some(function (item) { return !item.used; });
      try {
        var usedCount = items.filter(function (item) { return item.used; }).length;
        window.__qnAgentProgress = JSON.stringify({ mode: 'submit', page: pages + 1, used: usedCount, total: items.length });
      } catch (error) { }
      var next = buttonBy(/下一题|下一页|下一步|继续/);
      var submit = buttonBy(/提交|交卷|看结果|查看结果|生成结果|完成|确定/);
      if (next && remaining) { clickEl(next); pages += 1; await sleep(1250); continue; }
      if (submit && !remaining) { clickEl(submit); submitted = true; break; }
      // 自动跳题的问卷：点完选项页面已变，但没有“下一题”按钮。
      var afterText = textOf(document.body);
      if (remaining && afterText !== beforeText && (radioGroups().length || optionEls().length || sliderGroups().length)) {
        pages += 1;
        await sleep(500);
        continue;
      }
      if (next) { clickEl(next); pages += 1; await sleep(1250); continue; }
      break;
    }
    await sleep(2600);
    var nameEl = document.querySelector('#charName,.character-name,[class*=result-name],[class*=type-name],[class*=resultName]');
    var descEl = document.querySelector('#charDesc,.character-desc,[class*=result-desc],[class*=resultDesc]');
    var officialName = nameEl ? String(nameEl.innerText || nameEl.textContent || '').trim() : '';
    var officialDescription = descEl ? String(descEl.innerText || descEl.textContent || '').trim() : '';
    if (officialName === '加载中...' || officialName === '加载中…') officialName = '';
    return { ok: true, mode: 'submit', url: location.href, title: document.title, text: textOf(document.body).slice(0, 20000), submitted: submitted, pages: pages, officialName: officialName.slice(0, 200), officialDescription: officialDescription.slice(0, 1000) };
  }
  try { window.confirm = function () { return true; }; window.alert = function () { }; } catch (error) { }
  (async function () {
    try {
      var result = mode === 'submit' ? await submitAll() : await extractAll();
      window.__qnAgentResult = JSON.stringify(result);
    } catch (error) {
      window.__qnAgentResult = JSON.stringify({ ok: false, error: String(error && error.message || error) });
    }
  })();
})();
""".trimIndent()
