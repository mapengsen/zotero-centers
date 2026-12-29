/* Query history belongs to this local Zotero profile, across its main windows. */
var GlobalSearchHistory = {
  pref: "extensions.zoteroCenters.searchHistory",
  views: new Set(),

  read() {
    try {
      const saved = JSON.parse(Zotero.Prefs.get(this.pref, true) || "[]");
      return Array.isArray(saved) ? GlobalSearchCore.recentQueries(saved) : [];
    } catch { return []; }
  },

  write(values, removed) {
    const history = GlobalSearchCore.recentQueries(values);
    if (history.length) Zotero.Prefs.set(this.pref, JSON.stringify(history), true);
    else Zotero.Prefs.clear(this.pref, true);
    for (const refresh of this.views) refresh(history, removed);
  },

  attach(state, box, html, on, runQuery) {
    const { window, input } = state;
    const doc = window.document;
    const button = (name, text, title = text) => {
      const node = html("button", "global-search-history-" + name, text);
      node.type = "button";
      node.title = title;
      node.setAttribute("aria-label", title);
      return node;
    };
    const trigger = button("trigger", "历史", "搜索历史");
    box.insertBefore(trigger, box.lastElementChild);
    const panel = html("div");
    panel.id = "global-search-history";
    panel.hidden = true;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", "搜索历史");
    trigger.setAttribute("aria-controls", panel.id);
    trigger.setAttribute("aria-expanded", "false");
    const header = html("div", "global-search-history-header");
    const clear = button("clear", "清空全部");
    header.append(html("strong", "", "搜索历史"), clear);
    const list = html("div", "global-search-history-list");
    panel.append(header, list);
    // The toolbar clips its children. Float above the native item tree instead.
    doc.documentElement.append(panel);

    let pending, timer;
    const flush = () => {
      if (!pending) return;
      pending.submit = true;
      if (!pending.complete) return;
      window.clearTimeout(timer);
      const { query } = pending;
      pending = null;
      this.write([query, ...this.read()]);
    };
    const close = () => {
      panel.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
    };
    const position = () => {
      if (panel.hidden) return;
      const rect = input.getBoundingClientRect();
      if (!rect.width) return close();
      const width = Math.min(Math.max(rect.width, 230), window.innerWidth - 16);
      panel.style.width = width + "px";
      panel.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
      panel.style.top = rect.bottom + 5 + "px";
      panel.style.maxHeight = Math.min(348, window.innerHeight - rect.bottom - 16) + "px";
    };
    const render = values => {
      clear.hidden = !values.length;
      clear.textContent = "清空全部";
      clear.setAttribute("aria-label", clear.textContent);
      list.replaceChildren();
      if (!values.length) list.append(html("div", "global-search-history-empty", "暂无搜索记录"));
      for (const text of values) {
        const row = html("div", "global-search-history-row");
        const use = button("use", text);
        const remove = button("remove", "×", "删除搜索记录 " + text);
        use.addEventListener("click", () => {
          input.value = text;
          input.focus();
          runQuery(true);
        });
        remove.addEventListener("click", () => {
          const index = [...list.children].indexOf(row);
          this.write(this.read().filter(value => value !== text), text);
          const next = list.children[index] || list.lastElementChild;
          (next?.querySelector("button") || trigger).focus();
        });
        row.append(use, remove);
        list.append(row);
      }
    };
    const refresh = (values, removed) => {
      // A search still loading in another window must not undo a deletion.
      if (pending && (removed === null || (removed && GlobalSearchCore.normalize(removed) === GlobalSearchCore.normalize(pending.query)))) {
        window.clearTimeout(timer);
        pending = null;
      }
      if (panel.hidden) list.replaceChildren();
      else render(values);
    };
    const show = (allowEmpty = false) => {
      if (state.composing || !panel.hidden) return;
      flush();
      const values = this.read();
      if (!values.length && !allowEmpty) return;
      render(values);
      list.scrollTop = 0;
      panel.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      position();
    };
    const handleKey = event => {
      if (panel.hidden) return false;
      if (event.key === "Escape") {
        input.focus();
        close();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const row = event.target.closest(".global-search-history-row");
        const target = event.key === "ArrowDown"
          ? (row ? row.nextElementSibling : list.firstElementChild)
          : (row ? row.previousElementSibling : list.lastElementChild);
        (target?.querySelector("button") || input).focus();
      } else return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    };

    on(clear, "click", () => {
      if (clear.textContent !== "确认清空") {
        clear.textContent = "确认清空";
        clear.setAttribute("aria-label", clear.textContent);
        return;
      }
      this.write([], null);
      trigger.focus();
    });
    on(trigger, "click", () => panel.hidden ? show(true) : close());
    on(trigger, "keydown", handleKey);
    on(panel, "keydown", handleKey);
    on(input, "focus", () => show());
    on(input, "click", () => show());
    on(input, "blur", flush);
    const dismiss = event => {
      if (!panel.hidden && !box.contains(event.target) && !panel.contains(event.target)) close();
    };
    on(doc, "mousedown", dismiss, true);
    on(doc, "focusin", dismiss, true);
    on(window, "blur", close);
    on(window, "resize", position);
    const observer = new window.ResizeObserver(position);
    observer.observe(input);
    this.views.add(refresh);
    state.cleanups.push(() => {
      window.clearTimeout(timer);
      this.views.delete(refresh);
      observer.disconnect();
      panel.remove();
    });

    return {
      handleKey,
      // Only real user actions create candidates. Background refreshes and
      // fuzzy toggles cannot reinsert a deleted query.
      begin(query, submit) {
        close();
        window.clearTimeout(timer);
        if (query) pending = { query, submit };
        else flush();
      },
      complete(query) {
        if (pending?.query !== query || pending.complete) return;
        pending.complete = true;
        if (pending.submit) flush();
        else timer = window.setTimeout(flush, 900);
      },
      end() {
        close();
        flush();
        pending = null;
        window.clearTimeout(timer);
      }
    };
  }
};
