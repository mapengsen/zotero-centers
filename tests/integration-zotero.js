var IntegrationPromise = (async () => {
  const out = PathUtils.join(TEST_ROOT, "test-results", "integration.json");
  const results = { version: Centers.version, zotero: Zotero.version, checks: [], failures: [], suites: {} };
  const assert = (ok, text) => { if (!ok) throw new Error(text); };
  const wait = async (fn, text) => {
    for (let i = 0; i < 200; i++) { if (await fn()) return; await Zotero.Promise.delay(100); }
    throw new Error(text);
  };
  const save = () => IOUtils.writeJSON(out, results);
  const check = async (name, fn) => {
    results.running = name; await save();
    try { await fn(); results.checks.push(name); }
    catch (error) { results.failures.push({ name, message: String(error), stack: error?.stack }); }
    await save();
  };
  const suite = async (name, file, resultFile) => {
    results.running = name; await save();
    const scope = { Zotero, Services, ChromeUtils, IOUtils, PathUtils,
      TitleMerge: Centers.modules.merge, InlineExtra: Centers.modules.inline,
      Centers, Notes: Centers.modules.notes, Metrics: Centers.modules.metrics, Metadata: Centers.modules.metadata,
      TEST_ROOT, TEST_RESULT_PATH: PathUtils.join(TEST_ROOT, "test-results", resultFile) };
    Services.scriptloader.loadSubScript(Services.io.newFileURI(Zotero.File.pathToFile(
      PathUtils.join(TEST_ROOT, "tests", file))).spec, scope, "UTF-8");
    await scope.SuitePromise;
    const report = await IOUtils.readJSON(PathUtils.join(TEST_ROOT, "test-results", resultFile));
    results.suites[name] = { checks: report.checks, failures: report.failures, done: report.done, persisted: report.persisted };
    for (const text of report.checks) results.checks.push(`${name}: ${text}`);
    for (const error of report.failures) results.failures.push({ ...error, name: `${name}: ${error.name}` });
    await save();
  };
  try {
    await Zotero.uiReadyPromise;
    assert(Zotero.DataDirectory.dir.startsWith(PathUtils.join(TEST_ROOT, ".tools", "runs")), "Unsafe test data directory");
    const w = Zotero.getMainWindow(), doc = w.document, pane = w.ZoteroPane;
    w.resizeTo(1700, 1000);
    await Zotero.Libraries.userLibrary.waitForDataLoad("item");
    await wait(() => pane.itemsView?.tree, "Native item table missing");
    await pane.itemsView.waitForLoad();
    await check("One installed plugin initializes all modules", async () => {
      assert(doc.getElementById("global-search-input"), "Global search missing");
      assert(Centers.modules.inline.controllers.has(w), "Inline editing missing");
      assert(doc.getElementById("title-merge-tools"), "Merge tools missing");
      assert(Centers.modules.metrics.columnKey, "Index registration missing");
      assert(doc.getElementById("centers-metadata-toolbar"), "Metadata toolbar missing");
    });
    await suite("Title Merge", "suite-title-merge.js", "title-merge.json");
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const zoplicate = await AddonManager.getAddonByID("zoplicate@chenglongma.com");
    if (zoplicate?.isActive) { await zoplicate.disable(); await Zotero.Promise.delay(150); }
    await suite("Inline Edit", "suite-inline-extra.js", "inline-extra.json");
    Centers.modules.inline.controllers.get(w)?.cancel();
    const metrics = Centers.modules.metrics;
    const makeCollection = async (name, parent = null, libraryID = Zotero.Libraries.userLibraryID) => {
      const c = new Zotero.Collection(); c.name = name; c.libraryID = libraryID;
      if (parent) c.parentID = parent.id;
      await c.saveTx(); return c;
    };
    const makeItem = async (title, collection, extra = "", type = "journalArticle") => {
      const item = new Zotero.Item(type); item.libraryID = collection.libraryID;
      item.setField("title", title); if (extra) item.setField("extra", extra);
      item.addToCollection(collection.id); await item.saveTx(); return item;
    };
    const parent = await makeCollection("Centers 计数父目录");
    const child = await makeCollection("Centers 计数子目录", parent);
    const sibling = await makeCollection("Centers 共享目录");
    const empty = await makeCollection("Centers 空目录");
    const a = await makeItem("Centers A", parent, "CentersSharedMarker");
    const b = await makeItem("Centers B", parent);
    const c = await makeItem("Centers C", parent);
    a.addToCollection(sibling.id); await a.saveTx();
    await makeItem("Centers child", child);
    const standalone = new Zotero.Item("note"); standalone.libraryID = parent.libraryID;
    standalone.setNote("<p>Standalone note does not count</p>"); standalone.addToCollection(parent.id); await standalone.saveTx();
    const note = new Zotero.Item("note"); note.libraryID = parent.libraryID; note.parentItemID = a.id;
    note.setNote("<p>CentersNoteMarker</p>"); await note.saveTx();
    const pdf = await Zotero.Attachments.importFromFile({ file: PathUtils.join(TEST_ROOT, "tests", "paper.pdf"), parentItemID: a.id });
    await pane.collectionsView.selectByID("C" + parent.id);
    await wait(() => pane.itemsView.getRowIndexByID(a.id) !== false, "Parent folder not displayed");
    const count = id => metrics.counts.get(id);
    const indexTexts = () => pane.itemsView._rows.map((row, i) => metrics.getIndex(w, i)).filter(Boolean);
    const docIDs = () => pane.getSortedItems().filter(item => item.isRegularItem() && item.isTopLevelItem()).map(item => item.id);
    await check("Collection counts include descendant documents and exclude attachments and notes", async () => {
      await wait(() => count(parent.id) === 4 && count(child.id) === 1 && count(sibling.id) === 1 && count(empty.id) === 0, "Wrong recursive folder counts");
      metrics.decorateCollections(w);
      const index = pane.collectionsView.getRowIndexByID("C" + parent.id);
      const row = doc.getElementById(pane.collectionsView.id + "-row-" + index);
      assert(row?.querySelector(".centers-collection-count")?.textContent === "(4)", "Recursive folder count not rendered");
      const badge = row.querySelector(".centers-collection-count").getBoundingClientRect();
      const label = row.querySelector(".cell-text").getBoundingClientRect();
      assert(badge.width > 0 && badge.left >= label.right && badge.left - label.right < 10, "Folder count is not adjacent to the name");
      assert(parent.name === "Centers 计数父目录", "Stored folder name was changed");
    });
    await check("My Library displays its total including unfiled records and deduplicates collection membership", async () => {
      const libraryID = Zotero.Libraries.userLibraryID;
      const expected = (await Zotero.Items.getAll(libraryID, true, false)).filter(item => item.isRegularItem() && !item.isFeedItem && !item.deleted).length;
      await wait(() => metrics.libraryCounts.get(libraryID) === expected, "Personal library total is wrong");
      const unfiled = new Zotero.Item("journalArticle"); unfiled.libraryID = libraryID;
      unfiled.setField("title", "Centers unfiled record"); await unfiled.saveTx();
      await wait(() => metrics.libraryCounts.get(libraryID) === expected + 1, "Unfiled reference not included");
      const left = await makeCollection("Centers library count A"), right = await makeCollection("Centers library count B");
      unfiled.addToCollection(left.id); unfiled.addToCollection(right.id); await unfiled.saveTx();
      await wait(() => count(left.id) === 1 && count(right.id) === 1, "Library fixture membership did not refresh");
      assert(metrics.libraryCounts.get(libraryID) === expected + 1, "Shared reference counted more than once");
      unfiled.deleted = true; await unfiled.saveTx();
      await wait(() => metrics.libraryCounts.get(libraryID) === expected, "Trashed reference still in library total");
      unfiled.deleted = false; unfiled.removeFromCollection(left.id); unfiled.removeFromCollection(right.id); await unfiled.saveTx();
      await wait(() => metrics.libraryCounts.get(libraryID) === expected + 1, "Restored unfiled reference not counted");
      await pane.collectionsView.selectByID("L" + libraryID);
      metrics.decorateCollections(w);
      const index = pane.collectionsView.getRowIndexByID("L" + libraryID);
      const root = doc.getElementById(pane.collectionsView.id + "-row-" + index);
      assert(root?.querySelector(".centers-collection-count")?.textContent === `(${expected + 1})`, "My Library total not in native sidebar");
      await pane.collectionsView.selectByID("C" + parent.id);
    });
    await check("Index is visible as the first column and starts at one", async () => {
      await wait(() => pane.itemsView.tree._columns._columns[0].dataKey === metrics.columnKey, "Index is not first");
      const columns = pane.itemsView.tree._columns._columns;
      assert(!columns[0].hidden && columns[0].label === "Index", "Index is hidden or mislabeled");
      assert(JSON.stringify(indexTexts()) === '["1","2","3"]', "Wrong initial indices: " + indexTexts());
      const cells = doc.querySelectorAll("#zotero-items-tree .centers-index-cell .cell-text");
      assert([...cells].some(cell => cell.textContent === "1"), "Index not in the real table DOM");
    });
    await check("Index numbers precede native item icons without overlapping tree controls", async () => {
      for (const item of [a, b, c]) {
        const index = pane.itemsView.getRowIndexByID(item.id);
        const cell = doc.getElementById(pane.itemsView.id + "-row-" + index)?.querySelector(".centers-index-cell");
        const number = cell?.querySelector(".cell-text")?.getBoundingClientRect();
        const icon = cell?.querySelector(".item-icon")?.getBoundingClientRect();
        const control = cell?.querySelector(".twisty, .spacer-twisty")?.getBoundingClientRect();
        assert(number?.width > 0 && icon?.width > 0 && control?.width > 0, "Index components are not visible");
        assert(control.right <= number.left && number.right < icon.left, "Index is not ordered control, number, icon");
        assert(icon.right <= cell.getBoundingClientRect().right, "Item icon is clipped");
      }
    });
    await check("Index renumbers after sorting and is not itself a sort key", async () => {
      const manager = pane.itemsView.tree._columns;
      const titleIndex = manager._columns.findIndex(column => column.dataKey === "title");
      const before = docIDs().join();
      const snapshot = () => ({ ids: docIDs(), sort: pane.itemsView.getSortField(), direction: pane.itemsView.getSortDirection(),
        native: pane.itemsView._getColumns().map(col => [col.dataKey,col.sortDirection]),
        table: manager._columns.map(col => [col.dataKey,col.sortDirection]) });
      results.sortTrace = [snapshot()];
      await manager.toggleSort(titleIndex);
      results.sortTrace.push(snapshot());
      // The initial order can already match title ascending even when another
      // column is the active sort key. A second native click reverses that order.
      if (docIDs().join() === before) await manager.toggleSort(titleIndex);
      results.sortTrace.push(snapshot()); await save();
      await wait(() => docIDs().join() !== before, "Native sort did not change order");
      assert(pane.itemsView.getSortField() === "title", "Native title sort was replaced");
      assert(JSON.stringify(indexTexts()) === '["1","2","3"]', "Indices did not follow the new sort");
      for (const item of [a, b, c]) {
        const index = pane.itemsView.getRowIndexByID(item.id);
        const node = doc.getElementById(pane.itemsView.id + "-row-" + index);
        assert(node?.querySelector(".centers-index-cell .cell-text")?.textContent === metrics.getIndex(w, index), "Rendered Index did not follow the sort");
      }
      await wait(() => metrics.windows.get(w)?.manager === pane.itemsView.tree._columns, "Index controls did not settle");
      const currentManager = pane.itemsView.tree._columns;
      const indexColumn = currentManager._columns.findIndex(column => column.dataKey === metrics.columnKey);
      assert(indexColumn >= 0, "Index disappeared after sorting");
      const sort = pane.itemsView.getSortField();
      await currentManager.toggleSort(indexColumn);
      assert(pane.itemsView.getSortField() === sort, "Index was used as a sort key");
    });
    await check("Expanded child items have no number and do not consume an index", async () => {
      const index = pane.itemsView.getRowIndexByID(a.id);
      const clickTwisty = () => {
        const twisty = doc.getElementById(pane.itemsView.id + "-row-" + index)?.querySelector(".centers-index-cell > .twisty");
        const rect = twisty?.getBoundingClientRect();
        assert(rect?.width > 0 && rect.height > 0, "Native expansion arrow is missing");
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        w.windowUtils.sendMouseEvent("mousedown", x, y, 0, 1, 0);
        w.windowUtils.sendMouseEvent("mouseup", x, y, 0, 1, 0);
      };
      if (pane.itemsView.isContainerOpen(index)) {
        clickTwisty();
        await wait(() => !pane.itemsView.isContainerOpen(index), "Native arrow did not collapse children");
      }
      clickTwisty();
      await wait(() => pane.getSortedItems().some(item => item.id === pdf.id), "PDF child not expanded");
      for (let i = 0; i < pane.itemsView._rows.length; i++) {
        if (pane.itemsView.getRow(i).ref?.parentItemID) assert(metrics.getIndex(w, i) === "", "Child got an index");
      }
      assert(indexTexts().join() === "1,2,3", "Expanded children shifted document indices");
      clickTwisty();
      await wait(() => !pane.itemsView.isContainerOpen(index), "Native arrow did not collapse children");
      assert(!pane.getSortedItems().some(item => item.id === pdf.id), "Collapsed PDF is still visible");
    });
    await check("Native filtering restarts Index at one without changing folder count", async () => {
      doc.getElementById("zotero-tb-search").searchTextbox.value = "Centers B";
      await pane.search();
      assert(docIDs().length === 1 && indexTexts().join() === "1", "Filtered view has wrong indices");
      assert(count(parent.id) === 4, "Folder count followed the transient search filter");
      await pane.clearQuicksearch();
    });
    await check("Folder counters refresh after a document is moved between folders", async () => {
      b.removeFromCollection(parent.id); b.addToCollection(child.id); await b.saveTx();
      await wait(() => count(parent.id) === 4 && count(child.id) === 2, "Moving within a subtree changed its total");
      assert(indexTexts().join() === "1,2", "Index did not follow membership removal");
    });
    await check("Trash and restore update all affected folder counts", async () => {
      a.deleted = true; await a.saveTx();
      await wait(() => count(parent.id) === 3 && count(sibling.id) === 0, "Trashed item still counted");
      a.deleted = false; await a.saveTx();
      await wait(() => count(parent.id) === 4 && count(sibling.id) === 1, "Restored item not counted");
    });
    await check("Native merge updates the folder count and keeps a single document index", async () => {
      const x = await makeItem("Centers merge check", parent);
      const y = await makeItem("Centers merge check", parent, "", "preprint");
      await wait(() => count(parent.id) === 6, "New references not counted");
      const report = await Centers.modules.merge.engine.run(await Centers.modules.merge.engine.scan([x, y]));
      assert(!report.errors.length && report.completed.length === 1, "Merge failed");
      await wait(() => count(parent.id) === 5, "Counter did not follow merge");
      assert(indexTexts().join() === "1,2,3", "Indices did not follow merge");
    });
    const group = new Zotero.Group(); group.id = 9812010; group.name = "Centers 测试群组";
    group.description = "Isolated integration fixture";
    group.version = 1; group.editable = true; group.filesEditable = true; await group.saveTx();
    const groupFolder = await makeCollection("Centers 群组目录", null, group.libraryID);
    const groupItem = await makeItem("Centers group record", groupFolder, "CentersSharedMarker");
    await check("Group-library folders get independent document counters", async () => {
      await wait(() => count(groupFolder.id) === 1, "Group folder count missing");
      await wait(() => metrics.libraryCounts.get(group.libraryID) === 1, "Group library total missing or mixed with personal library");
    });
    const search = Centers.modules.search;
    await pane.collectionsView.selectByID("C" + parent.id);
    const searchUI = async text => {
      const input = doc.getElementById("global-search-input"); input.value = text;
      input.dispatchEvent(new w.Event("input", { bubbles: true }));
      await wait(() => !input.hasAttribute("aria-busy") && /篇$/.test(doc.querySelector(".global-search-status").textContent), "Search UI timed out");
    };
    await check("Fuzzy search defaults on, finds EOv2 across libraries and toggles live without changing the query", async () => {
      const toggle = doc.getElementById("global-search-fuzzy");
      const input = doc.getElementById("global-search-input");
      const status = doc.querySelector(".global-search-status");
      assert(Zotero.Prefs.get(search.fuzzyPref, true) === undefined && toggle?.checked
        && toggle.getBoundingClientRect().width > 0, "Fresh profile must show an enabled fuzzy search checkbox");
      b.setField("shortTitle", "evo2"); await b.saveTx();
      groupItem.setField("shortTitle", "Evo 2"); await groupItem.saveTx();
      try {
        await searchUI("EOv2");
        assert(docIDs().length === 2 && docIDs().includes(b.id) && docIDs().includes(groupItem.id)
          && status.textContent === "2 篇 · 模糊 2 篇", "Missing fuzzy matches in the native item tree");
        toggle.click();
        await wait(() => !input.hasAttribute("aria-busy") && status.textContent === "0 篇" && !docIDs().length,
          "Turning off fuzzy matching left stale results");
        assert(input.value === "EOv2" && Zotero.Prefs.get(search.fuzzyPref, true) === false, "Disabled choice or query was lost");
        await searchUI("EVO2");
        assert(docIDs().join() === String(b.id), "Literal mode no longer matches case-insensitive substrings");
        toggle.click();
        await wait(() => !input.hasAttribute("aria-busy") && docIDs().length === 2
          && status.textContent === "2 篇 · 模糊 1 篇", "Re-enabling did not restore the additional match");
      } finally {
        if (!toggle.checked) toggle.click();
        await search.clear(search.windows.get(w));
      }
      assert(pane.getCollectionTreeRows()[0].id === "C" + parent.id, "Fuzzy search did not restore the prior folder");
    });
    const historyPref = "extensions.zoteroCenters.searchHistory";
    const savedQueries = () => JSON.parse(Zotero.Prefs.get(historyPref, true) || "[]");
    await check("Global search history records completed terms, replays them and deletes without changing search results", async () => {
      const input = doc.getElementById("global-search-input");
      const panel = doc.getElementById("global-search-history");
      const trigger = doc.querySelector(".global-search-history-trigger");
      const clear = panel.querySelector(".global-search-history-clear");
      const toggle = doc.getElementById("global-search-fuzzy");
      const status = doc.querySelector(".global-search-status");
      const entries = () => [...panel.querySelectorAll(".global-search-history-use")];
      const press = (node, key) => node.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      try {
        assert(trigger.getBoundingClientRect().width > 0 && savedQueries().includes("EVO2"), "History button or completed query missing");
        input.focus(); input.click();
        assert(!panel.hidden && entries()[0].textContent === "EVO2", "Clicking search did not show recent terms");
        const pos = entries()[0].getBoundingClientRect();
        assert(pos.width > 0 && pos.top > input.getBoundingClientRect().bottom
          && doc.elementFromPoint(pos.left + 10, pos.top + 6) === entries()[0], "History is obscured by the native table");
        press(input, "ArrowDown");
        assert(doc.activeElement === entries()[0], "Down arrow did not focus recent searches");
        press(entries()[0], "Escape");
        assert(panel.hidden && doc.activeElement === input, "Escape did not return to the search box");
        await searchUI("CentersNoteM");
        await searchUI("CentersNoteMarker");
        await wait(() => savedQueries()[0] === "CentersNoteMarker", "Idle search was not saved");
        assert(!savedQueries().includes("CentersNoteM") && panel.hidden, "Saved a partial term or covered search results");
        await searchUI("CentersSharedMarker");
        press(input, "Enter");
        await wait(() => !input.hasAttribute("aria-busy") && savedQueries()[0] === "CentersSharedMarker", "Submitted term missing");
        trigger.click();
        assert(entries()[1]?.textContent === "CentersNoteMarker", "Recency order incorrect");
        entries()[1].click();
        await wait(() => !input.hasAttribute("aria-busy") && input.value === "CentersNoteMarker"
          && docIDs().join() === String(a.id) && status.textContent === "1 篇", "History did not run the original search");
        assert(panel.hidden && savedQueries()[0] === "CentersNoteMarker"
          && savedQueries().filter(x => x === "CentersNoteMarker").length === 1, "History replay was duplicated");
        trigger.click();
        panel.querySelector(".global-search-history-remove").click();
        assert(!panel.hidden && !savedQueries().includes("CentersNoteMarker") && savedQueries().includes("CentersSharedMarker")
          && docIDs().join() === String(a.id) && input.value === "CentersNoteMarker", "Single deletion changed search or removed other entries");
        toggle.click();
        await wait(() => !input.hasAttribute("aria-busy"), "Fuzzy toggle did not settle");
        assert(!savedQueries().includes("CentersNoteMarker"), "Background search restored deleted history");
        // Clear history while another query is still waiting for the event loop.
        press(input, "Enter");
        trigger.click();
        clear.click();
        assert(savedQueries().length && clear.textContent === "确认清空", "Missing confirmation before clearing history");
        clear.click();
        await wait(() => !input.hasAttribute("aria-busy"), "Pending search failed to settle after clearing history");
        assert(Zotero.Prefs.get(historyPref, true) === undefined && !entries().length && !panel.hidden,
          "Clear all left stored or visible history");
        assert(input.value === "CentersNoteMarker" && docIDs().join() === String(a.id), "Clearing history cleared the active query");
      } finally {
        if (!toggle.checked) toggle.click();
        await search.clear(search.windows.get(w));
      }
      assert(!savedQueries().length, "Leaving a search restored deleted history");
    });
    await check("Integrated global search finds metadata and child notes", async () => {
      assert((await search.engine.search(w, "CentersNoteMarker")).some(result => result.id === a.id), "Child note search missing");
      await searchUI("CentersSharedMarker");
      assert(docIDs().includes(a.id) && docIDs().includes(groupItem.id) && docIDs().length === 2, "Cross-library search failed");
      assert(indexTexts().join() === "1,2", "Cross-library headers changed the sequence");
      assert(pane.getSelectedLibraryIDs().length === 2, "Native cross-library context missing");
    });
    await check("Global search retains native quick-search refinement and sequential Index", async () => {
      doc.getElementById("zotero-tb-search").searchTextbox.value = "Centers group record";
      await pane.search();
      assert(docIDs().join() === String(groupItem.id) && indexTexts().join() === "1", "Native refinement or Index failed");
      doc.getElementById("zotero-tb-search").searchTextbox.value = ""; await pane.search();
    });
    await check("Global search displays new results after the collections tree rebuilds library rows", async () => {
      await search.clear(search.windows.get(w));
      await pane.collectionsView.selectByID("L" + parent.libraryID);
      const previousRow = pane.itemsView.collectionTreeRows[0];
      await pane.collectionsView.reload();
      const selected = pane.collectionsView.waitForSelect();
      pane.collectionsView.selection.selectEventsSuppressed = false;
      await selected;
      assert(pane.getCollectionTreeRows()[0] !== previousRow && pane.itemsView.collectionTreeRows[0] === previousRow,
        "Fixture must rebuild the sidebar row while the item tree keeps the original");
      await searchUI("CentersNoteMarker");
      assert(doc.querySelector(".global-search-status").textContent === "1 篇" && docIDs().join() === String(a.id),
        "Search count changed but the item tree kept its old rows");
      await searchUI("CentersSharedMarker");
      assert(docIDs().length === 2 && docIDs().includes(a.id) && docIDs().includes(groupItem.id), "Changing query lost cross-library results");
      await search.clear(search.windows.get(w));
      assert(docIDs().includes(b.id), "Clearing search kept the filtered library results");
      await pane.collectionsView.selectByID("C" + parent.id);
      await searchUI("CentersSharedMarker");
    });
    await check("Global-search results still allow inline editing and refresh the search index", async () => {
      const inline = Centers.modules.inline.controllers.get(w);
      assert(await inline.open(a, pane.itemsView, "shortTitle"), "Inline editor missing in search results");
      inline.editor.input.value = "Centers edited shortcut"; assert(await inline.finish(false), "Inline save failed");
      assert((await search.engine.search(w, "Centers edited shortcut")).some(result => result.id === a.id), "Edited value not searchable");
      await search.clear(search.windows.get(w));
      assert(pane.getCollectionTreeRows()[0].id === "C" + parent.id, "Search did not restore the prior directory");
    });
    await check("Integrated inline Extra editing remains available next to Index", async () => {
      const inline = Centers.modules.inline.controllers.get(w);
      assert(await inline.open(a, pane.itemsView, "extra"), "Extra editor missing");
      inline.editor.input.value = "Centers combined note"; assert(await inline.finish(false), "Extra save failed");
      assert(a.getField("shortTitle") === "Centers edited shortcut" && a.getField("extra") === "Centers combined note", "Fields were mixed");
    });
    let grandchild, deepItem;
    await check("Recursive totals include every depth and deduplicate shared collection membership", async () => {
      grandchild = await makeCollection("Centers 深层目录", child);
      deepItem = await makeItem("Centers deep record", grandchild);
      await wait(() => count(parent.id) === 6 && count(child.id) === 3 && count(grandchild.id) === 1, "Deep references were not accumulated");
      deepItem.addToCollection(child.id); deepItem.addToCollection(parent.id); await deepItem.saveTx();
      const emptyDescendant = await makeCollection("Centers 无文献子目录", grandchild);
      await wait(() => count(emptyDescendant.id) === 0, "Empty folder not counted");
      assert(count(parent.id) === 6 && count(child.id) === 3 && count(grandchild.id) === 1, "Folders or overlapping references were counted twice");
      const onlyDescendants = await makeCollection("Centers 仅子目录含文献");
      const nested = await makeCollection("Centers 文献子目录", onlyDescendants);
      await makeItem("Centers descendant one", nested); await makeItem("Centers descendant two", nested);
      await wait(() => count(onlyDescendants.id) === 2 && count(nested.id) === 2, "Parent without direct references did not show its descendants' documents");
    });
    await check("Moving a nested folder refreshes old and new ancestors", async () => {
      deepItem.removeFromCollection(parent.id); deepItem.removeFromCollection(child.id); await deepItem.saveTx();
      grandchild.parentID = sibling.id; await grandchild.saveTx();
      await wait(() => count(parent.id) === 5 && count(child.id) === 2 && count(sibling.id) === 2 && count(grandchild.id) === 1, "Ancestor totals did not follow the moved subtree");
    });
    await check("One toolbar click collapses nested directories in personal and group libraries", async () => {
      const tree = pane.collectionsView;
      const groupChild = await makeCollection("Centers 群组子目录", groupFolder, group.libraryID);
      const personalChild = await makeCollection("Centers 折叠三级目录", child);
      const visible = id => tree.getRowIndexByID(id);
      const open = id => visible(id) !== false && tree.isContainerOpen(visible(id));
      const parentID = "C" + parent.id, childID = "C" + child.id, groupID = "C" + groupFolder.id;
      const libraryIDs = [parent.libraryID, group.libraryID].map(id => "L" + id);
      await tree.selectByID("C" + groupChild.id);
      await tree.selectByID("C" + personalChild.id);
      assert(libraryIDs.every(open) && [parentID, childID, groupID].every(open), "Nested fixture rows were not expanded");
      const button = doc.getElementById("centers-collapse-collections");
      assert(button?.previousElementSibling.id === "zotero-tb-collection-add", "Collapse button missing from the left toolbar");
      assert(button.getBoundingClientRect().width > 0, "Collapse button was not visible");
      button.click();
      await wait(() => !button.disabled && !open(parentID) && !open(groupID), "One click did not collapse both libraries' folders");
      assert(libraryIDs.every(open) && visible(childID) === false && visible("C" + groupChild.id) === false,
        "Collapse hid a library root or left a child visible");
      assert(pane.getCollectionTreeRows()[0].id === parentID && pane.itemsView.collectionTreeRows[0].id === parentID,
        "Selection did not move to the visible parent");
      await tree.toggleOpenState(visible(parentID));
      assert(visible(childID) !== false && !open(childID) && visible("C" + personalChild.id) === false,
        "Reopening the parent restored its old expanded descendants");
      a.setField("extra", "CentersSharedMarker"); await a.saveTx();
      await searchUI("CentersSharedMarker");
      assert(docIDs().includes(a.id) && docIDs().includes(groupItem.id) && docIDs().length === 2,
        "Collapse fixture did not start with two search results");
      button.click();
      await wait(() => !button.disabled && !open(parentID), "Collapse did not complete during global search");
      assert(docIDs().includes(a.id) && docIDs().includes(groupItem.id) && docIDs().length === 2,
        "Collapsing folders lost active search results");
      await search.clear(search.windows.get(w));
    });
    await check("Automatically locates selected search results without changing unrelated folder states", async () => {
      const tree = pane.collectionsView;
      const root = await makeCollection("Centers locate A root");
      const nested = await makeCollection("Centers locate target", root);
      const nestedChild = await makeCollection("Centers locate target child", nested);
      const otherTarget = await makeCollection("Centers locate B second target");
      const untouchedOpen = await makeCollection("Centers locate C keep expanded");
      await makeCollection("Centers locate expanded child", untouchedOpen);
      const untouchedClosed = await makeCollection("Centers locate D keep collapsed");
      await makeCollection("Centers locate collapsed child", untouchedClosed);
      const filed = await makeItem("CentersLocateProbe filed", nested);
      filed.addToCollection(otherTarget.id); await filed.saveTx();
      const unfiled = new Zotero.Item("journalArticle");
      unfiled.setField("title", "CentersLocateProbe unfiled"); await unfiled.saveTx();
      const row = collection => tree.getRowIndexByID("C" + collection.id);
      const open = collection => row(collection) !== false && tree.isContainerOpen(row(collection));
      const background = collection => {
        const element = doc.getElementById(`${tree.id}-row-${row(collection)}`);
        return element && w.getComputedStyle(element).backgroundColor;
      };
      await tree.selectByID("L" + root.libraryID);
      if (open(nested)) await tree.toggleOpenState(row(nested));
      if (open(root)) await tree.toggleOpenState(row(root));
      if (!open(untouchedOpen)) await tree.toggleOpenState(row(untouchedOpen));
      if (open(untouchedClosed)) await tree.toggleOpenState(row(untouchedClosed));
      assert(row(nested) === false && open(untouchedOpen) && !open(untouchedClosed), "Folder fixture states were not set");

      const toggle = doc.getElementById("centers-auto-locate-collections");
      const collections = Centers.modules.collections;
      assert(Zotero.Prefs.get(collections.autoLocatePref, true) === undefined, "Fresh profile must have no saved auto-locate choice");
      assert(toggle?.getBoundingClientRect().width > 0 && toggle.getAttribute("aria-pressed") === "true", "Auto-locate toggle missing or disabled by default");
      await searchUI("CentersLocateProbe");
      const normalBackground = background(otherTarget);
      await pane.itemsView.selectItems([filed.id]);
      try {
        await wait(() => toggle.getAttribute("aria-pressed") === "true" && open(nested)
          && background(nested) && background(nested) === background(otherTarget)
          && background(otherTarget) !== normalBackground, "Both target folders were not revealed and highlighted");
        assert(row(nestedChild) !== false && open(untouchedOpen) && !open(untouchedClosed), "Unrelated folder state changed");
        assert(pane.getCollectionTreeRows()[0].id === "L" + root.libraryID && docIDs().includes(filed.id)
          && docIDs().includes(unfiled.id) && docIDs().length === 2
          && pane.itemsView.getSelectedItems(true).join() === String(filed.id), "Locating folders changed the active global search or selection");

        const highlight = background(nested);
        await tree.setHighlightedRows(["C" + nested.id]);
        await tree.setHighlightedRows();
        assert(background(nested) === highlight, "Releasing the native Ctrl highlight cleared the automatic highlight");
        await pane.itemsView.selectItems([unfiled.id]);
        await wait(() => background(nested) !== highlight, "Selecting an unfiled item did not clear the prior highlight");
        assert(open(nested) && open(untouchedOpen) && !open(untouchedClosed), "Selecting an unfiled item changed folder states");
        await pane.itemsView.selectItems([filed.id]);
        await wait(() => background(nested) === highlight, "Selecting another document did not restore its highlight");
      } finally {
        if (toggle.getAttribute("aria-pressed") === "true") toggle.click();
        await search.clear(search.windows.get(w));
      }
      assert(toggle.getAttribute("aria-pressed") === "false" && background(otherTarget) === normalBackground, "Turning off auto-locate did not clear its highlights");
      collections.removeFromWindow(w);
      collections.addToWindow(w);
      assert(Zotero.Prefs.get(collections.autoLocatePref, true) === false
        && doc.getElementById(toggle.id)?.getAttribute("aria-pressed") === "false", "Reopening the toolbar lost the saved disabled setting");
    });
    if (Zotero.isWin) await check("Toolbar and item menu copy the selected local PDF from the native item list", async () => {
      const item = await makeItem("CentersCopyPDFProbe", parent);
      const pdf = await Zotero.Attachments.importFromFile({ file: PathUtils.join(TEST_ROOT, "tests", "paper.pdf"), parentItemID: item.id });
      const path = await pdf.getFilePathAsync();
      const toolbar = doc.getElementById("centers-copy-pdf-toolbar");
      assert(toolbar?.previousElementSibling.classList.contains("global-search-status"), "Copy button is missing beside global search");
      const plugin = Centers.modules.pdfCopy;
      const originalLabel = toolbar.getAttribute("label");
      const copiedLabel = Zotero.locale.startsWith("zh") ? "已复制 PDF" : "PDF copied";
      const originalOpenDialog = w.openDialog;
      const { copyFile } = plugin;
      const copiedPaths = [];
      const openedDialogs = [];
      plugin.copyFile = file => copiedPaths.push(file);
      w.openDialog = function (...args) {
        openedDialogs.push(args[0]);
        return originalOpenDialog.apply(this, args);
      };
      try {
        await searchUI("CentersCopyPDFProbe");
        await pane.itemsView.selectItems([item.id]);
        await wait(() => !toolbar.disabled, "Copy button was not enabled for a search result with a PDF");
        toolbar.click();
        await wait(() => copiedPaths.length === 1 && !toolbar.disabled, "Toolbar did not copy a PDF");
        assert(copiedPaths[0] === path && docIDs().join() === String(item.id), "Toolbar copied the wrong file or changed the search results");
        assert(toolbar.getAttribute("label") === copiedLabel, "Copy confirmation did not appear in the toolbar");

        await search.clear(search.windows.get(w));
        await pane.collectionsView.selectByID("C" + parent.id);
        await pane.itemsView.selectItems([pdf.id]);
        const popup = doc.getElementById("zotero-itemmenu");
        for (let i = 0; i < 2; i++) {
          await pane.buildItemContextMenu();
          popup.dispatchEvent(new w.Event("popupshowing"));
          const menu = doc.getElementById("centers-copy-pdf-menu");
          assert(menu?.previousElementSibling.classList.contains("zotero-menuitem-show-file"), "Copy menu is missing beside Show File");
          menu.dispatchEvent(new w.Event("command"));
          await wait(() => copiedPaths.length === i + 2 && !toolbar.disabled, "Item menu did not copy the selected attachment");
          assert(copiedPaths.at(-1) === path, "Item menu copied the wrong attachment");
          assert(toolbar.getAttribute("label") === copiedLabel, "Item menu did not show its confirmation in the toolbar");
        }
        await pane.itemsView.selectItems([item.id, a.id]);
        assert(pane.getSelectedItems(true).length === 2, "Multiple-selection fixture did not select two visible items");
        await wait(() => toolbar.disabled, "Multiple selection did not disable the single-file command");
        await wait(() => toolbar.getAttribute("label") === originalLabel, "Copy confirmation did not clear");
        assert(!openedDialogs.length, "Copying a PDF opened a window that can take focus");
      } finally {
        plugin.copyFile = copyFile;
        w.openDialog = originalOpenDialog;
        await search.clear(search.windows.get(w));
      }
    });
    const info = { id: Centers.id, version: Centers.version, rootURI: Centers.rootURI };
    await suite("Editable Notes", "suite-notes.js", "notes.json");
    await suite("Metadata", "suite-metadata.js", "metadata.json");
    await check("Disable cleans up all combined features and re-enable restores one copy", async () => {
      const lastQuery = savedQueries()[0];
      doc.getElementById("global-search-fuzzy").click();
      await Centers.shutdown(false);
      assert(!doc.getElementById("global-search-input") && !doc.getElementById("global-search-fuzzy") && !doc.getElementById("title-merge-tools")
        && !doc.getElementById("centers-metadata-toolbar") && !doc.getElementById("centers-collapse-collections")
        && !doc.getElementById("centers-auto-locate-collections") && !doc.getElementById("global-search-history")
        && !doc.querySelector(".centers-collection-count"), "Combined UI not removed");
      await Centers.init(info); Centers.addToWindow(w);
      await wait(() => doc.querySelectorAll("#global-search-input").length === 1 && Centers.modules.metrics.columnKey, "Features not restored");
      assert(doc.querySelectorAll("#global-search-fuzzy").length === 1 && !doc.getElementById("global-search-fuzzy").checked,
        "Fuzzy search did not remember the disabled setting");
      doc.querySelector(".global-search-history-trigger").click();
      assert(lastQuery && doc.querySelectorAll("#global-search-history").length === 1
        && doc.querySelector(".global-search-history-use")?.textContent === lastQuery, "Search history lost on reload");
      doc.querySelector(".global-search-history-trigger").click();
      assert(doc.querySelectorAll("#centers-metadata-toolbar").length === 1, "Metadata toolbar not restored");
      assert(doc.querySelectorAll("#centers-collapse-collections").length === 1, "Collapse toolbar not restored");
      assert(doc.querySelectorAll("#centers-auto-locate-collections").length === 1, "Auto-locate toolbar not restored");
      const persistedNote = results.suites["Editable Notes"].persisted;
      assert(persistedNote, "No saved note to check after re-enable");
      const noteParent = await Zotero.Items.getAsync(persistedNote.id);
      await wait(() => Centers.modules.notes.getValue(noteParent) === persistedNote.value, "Notes did not persist across disable and re-enable");
      results.lifecycleReady = true;
    });
    await check("Installing Centers pauses three real legacy addons and disabling restores them", async () => {
      await Centers.shutdown(false);
      for (const name of ["global-search", "inline-extra", "title-merge"]) {
        const install = await AddonManager.getInstallForFile(Zotero.File.pathToFile(PathUtils.join(TEST_ROOT, ".cache", name + ".xpi")));
        await install.install();
      }
      await wait(async () => (await Promise.all(Centers.legacyIDs.map(id => AddonManager.getAddonByID(id)))).every(addon => addon?.isActive), "Legacy addons not active");
      await Centers.init(info); Centers.addToWindow(w);
      assert((await Promise.all(Centers.legacyIDs.map(id => AddonManager.getAddonByID(id)))).every(addon => !addon.isActive), "Legacy addons not paused");
      assert(doc.querySelectorAll("#global-search-input").length === 1, "Duplicate search boxes");
      await Centers.shutdown(true);
      await wait(async () => (await Promise.all(Centers.legacyIDs.map(id => AddonManager.getAddonByID(id)))).every(addon => addon.isActive), "Legacy addons not restored");
      await Centers.init(info); Centers.addToWindow(w);
      results.migrationReady = true;
    });
  }
  catch (error) { results.failures.push({ name: "runner", message: String(error), stack: error.stack }); }
  results.done = true; delete results.running; await save();
})();
