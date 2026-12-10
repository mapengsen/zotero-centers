var CentersPDFCopyPlugin = {
  windows: new Map(),

  addToWindow(window) {
    if (!Zotero.isWin || this.windows.has(window)) return;
    const doc = window.document;
    const search = doc.querySelector("#global-search-host .global-search-status");
    const itemMenu = doc.getElementById("zotero-itemmenu");
    if (!search || !itemMenu) return;

    const chinese = Zotero.locale.startsWith("zh");
    const label = chinese ? "复制 PDF" : "Copy PDF";
    const tooltip = chinese ? "复制本地 PDF 文件到剪贴板" : "Copy the local PDF file to the clipboard";
    const button = doc.createXULElement("toolbarbutton");
    button.id = "centers-copy-pdf-toolbar";
    button.className = "zotero-tb-button";
    button.setAttribute("label", label);
    button.setAttribute("tooltiptext", tooltip);
    button.style.cssText = "width: auto; flex-shrink: 0; margin-inline-start: 8px; white-space: nowrap;";
    search.after(button);

    const menu = doc.createXULElement("menuitem");
    menu.id = "centers-copy-pdf-menu";
    menu.setAttribute("label", label);
    // Native Zotero removes its locate actions before rebuilding the item menu.
    menu.setAttribute("zotero-locate", "true");

    const pane = window.ZoteroPane;
    let busy = false;
    let feedbackTimer;
    const showFeedback = (title, message) => {
      window.clearTimeout(feedbackTimer);
      button.setAttribute("label", title);
      button.setAttribute("tooltiptext", message);
      feedbackTimer = window.setTimeout(() => {
        button.setAttribute("label", label);
        button.setAttribute("tooltiptext", tooltip);
      }, 2400);
    };
    const selected = () => {
      const items = pane.getSelectedItems(false, { libraryTabOnly: true });
      if (items.length !== 1 || items[0].deleted) return null;
      const item = items[0];
      if (item.isFileAttachment() && item.isPDFAttachment()) return item;
      return item.isRegularItem() && Zotero.Items.get(item.getAttachments())
        .some(attachment => attachment.isFileAttachment() && attachment.isPDFAttachment()) ? item : null;
    };
    const update = () => { button.disabled = busy || !selected(); };
    const showMenu = event => {
      if (event.target !== itemMenu) return;
      menu.remove();
      const showFile = itemMenu.querySelector(".zotero-menuitem-show-file");
      if (!busy && showFile && selected()) showFile.after(menu);
    };
    const copy = async () => {
      const item = busy ? null : selected();
      if (!item) return;
      busy = true;
      update();
      try {
        const path = await this.localPDF(item);
        if (!button.isConnected) return;
        if (!path) {
          showFeedback(chinese ? "未找到本地 PDF" : "No local PDF found",
            chinese ? "下载或恢复附件后再复制。" : "Download or restore the attachment, then try again.");
          return;
        }
        this.copyFile(path);
        showFeedback(chinese ? "已复制 PDF" : "PDF copied",
          chinese ? "按 Ctrl+V 粘贴文件。" : "Press Ctrl+V to paste the file.");
      } catch (error) {
        Zotero.logError(error);
        if (button.isConnected) showFeedback(chinese ? "无法复制 PDF" : "Could not copy the PDF",
          chinese ? "请重试。" : "Please try again.");
      } finally {
        busy = false;
        if (button.isConnected) update();
      }
    };
    button.addEventListener("command", copy);
    menu.addEventListener("command", copy);
    itemMenu.addEventListener("popupshowing", showMenu);
    let view;
    this.windows.set(window, () => {
      window.clearTimeout(feedbackTimer);
      view?.onSelect.removeListener(update);
      view?.onRefresh.removeListener(update);
      itemMenu.removeEventListener("popupshowing", showMenu);
      menu.remove();
      button.remove();
    });
    button.disabled = true;
    const attach = () => {
      if (!button.isConnected || !pane.itemsView) return;
      view = pane.itemsView;
      view.onSelect.addListener(update);
      view.onRefresh.addListener(update);
      update();
    };
    if (pane.itemsView) attach();
    else Zotero.uiReadyPromise.then(attach).catch(error => Zotero.logError(error));
  },

  async localPDF(item) {
    const attachments = item.isRegularItem() ? await item.getBestAttachments() : [item];
    for (const attachment of attachments) {
      if (!attachment.isFileAttachment() || !attachment.isPDFAttachment()) continue;
      const path = await attachment.getFilePathAsync();
      if (path) return path;
    }
    return null;
  },

  copyFile(path) {
    // Gecko exports this nsIFile to the Windows clipboard as CF_HDROP.
    const flavor = "application/x-moz-file";
    const transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
    transferable.init(null);
    transferable.addDataFlavor(flavor);
    transferable.setTransferData(flavor, Zotero.File.pathToFile(path));
    Services.clipboard.setData(transferable, null, Ci.nsIClipboard.kGlobalClipboard);
  },

  removeFromWindow(window) {
    this.windows.get(window)?.();
    this.windows.delete(window);
  },

  shutdown() {
    for (const window of this.windows.keys()) this.removeFromWindow(window);
  }
};
