**zotero-centers** 已收录于 Zotero 中文插件商店，支持 Zotero **10.0.x**。商店通过现有条目自动采集正式发行版。

- 仓库：https://github.com/mapengsen/zotero-centers
- 正式发行版：https://github.com/mapengsen/zotero-centers/releases/tag/v1.2.19
- 安装包：https://github.com/mapengsen/zotero-centers/releases/download/v1.2.19/zotero-centers-1.2.19.xpi
- 插件商店：https://plugins.zotero-chinese.com/
- 自动更新：https://github.com/mapengsen/zotero-centers/releases/latest/download/updates.json
- 插件 ID：`zotero-centers@mapengsen.github.io`
- 协议：MIT
- 分类：`metadata`、`utility`

集成原 Global Search、Inline Extra 和 Title Merge 的全部功能，另增加文库总数、目录及全部子目录的文献总数，以及按当前列表顺序从 1 编号的 Index 首列。「我的文库」总数包含未分类文献，各群组文库分别统计。无需安装三个独立插件，也不依赖 Zoplicate。包含跨文库原生列表搜索、短标题/其他/笔记行内编辑、右侧一键跨类型同标题合并与进度/停止操作。只统计普通文献，附件与笔记不占目录计数和 Index；同一条记录在多个子目录重复归类时，祖先总数只计一次。

主条目优先级为期刊论文 > 会议论文 > 预印本 > 其他，保留主条目字段并补空值。合并通过 Zotero 原生事务保留附件、批注、笔记、标签、分类和引用替代关系，另归档原始元数据。目录数量和 Index 仅用于显示，不写入文献字段。本插件没有遥测；更新检查由 Zotero 使用上述 GitHub 更新地址执行。

1.2.1 支持按 DOI、标题等批量添加文献，或通过 Zotero 原生向导导入 BibTeX、RIS、Zotero RDF。右键可核对多来源元数据并原位更新已有条目。标识符和标题查询使用公开接口，用户可在预览里查看各来源的返回状态。

1.2.10 随包提供 ISO 4 期刊简称库，支持按 ISSN 或完整刊名匹配。批量元数据查询对各来源独立排队并自动重试临时错误，日期冲突时可先写入其他字段。新版还会清理题名中的等宽字体标记，修复旧条目通过 Zotero 引用到 Word 时显示 `<tt>` 的问题。验证报告见 `docs/validation-1.2.10.json`。

1.2.14 默认开启「自动定位分类」。选中文献即可展开并标黄所属分类，保留其他分支的展开状态和当前搜索结果。左侧工具栏也可以一键折叠目录。验证报告见 `docs/validation-1.2.14.json`。

1.2.15 在 Windows 上新增「复制 PDF」。选中文献或 PDF 附件后，可以从顶部工具栏或右键菜单复制文件，再粘贴到目标位置。验证报告见 `docs/validation-1.2.15.json`。

1.2.16 支持在批量添加时把文库中已有的原条目加入目标分类，可与新文献一起勾选写入。验证报告见 `docs/validation-1.2.16.json`。

1.2.17 将「复制 PDF」的结果提示放在工具栏按钮上，修复切换到其他应用后焦点被拉回 Zotero 的问题。验证报告见 `docs/validation-1.2.17.json`。

1.2.18 默认开启全局模糊搜索。输入 `EOv2` 可以找到 `evo2` 和 `Evo 2`，搜索框旁可随时关闭并记住设置。验证报告见 `docs/validation-1.2.18.json`。

1.2.19 支持查看最近 20 条本地搜索历史。点击记录可重新搜索，支持单条删除和确认后清空全部。删除历史不影响当前搜索结果和文献。验证报告见 `docs/validation-1.2.19.json`。

收录记录见 [中文插件商店 #357](https://github.com/zotero-chinese/zotero-plugins/issues/357) 和 [插件爬虫 #306](https://github.com/syt2/zotero-addons-scraper/pull/306)。
