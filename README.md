# 移动端体验优化 · Mobile UX

让 CodexHost Web 在手机上更顺手。翻聊天记录时，顶栏和输入框留在原位。在 iPhone 上打字时，输入框贴着键盘；收起键盘，就能继续从顶部标签切换会话。

## 安装

打开 CodexHost 插件市场，搜索 **移动端体验优化** 或 **Mobile UX**，安装后启用，再打开手机网页或主屏幕 PWA。也可以从 [GitHub Releases](https://github.com/yuanruoyu515/codexhost-mobile-ux/releases) 下载扩展 ZIP，通过 CodexHost 的本地安装入口导入。

## 菜单和输入

- 输入框里的权限、Harness、工作位置和项目菜单，会从点按的按钮处弹出，样式和 iPhone 系统菜单一致。
- 打开左侧栏，点会话、工作区或分区旁的操作按钮，菜单会从屏幕底部展开。滑动长菜单时，标题、简介和返回键保持可见，点面板上方即可返回。
- 顶部会话标签可展开或收起。键盘打开时标签暂时收起，给消息和草稿留出空间。快速翻到较早的消息后，可点输入框上方的箭头回到最新消息。
- 手机设置先显示分组，点开一项查看详情，返回时回到刚才的位置。

| 会话标签和输入工具栏 | 从侧栏打开会话操作 |
| --- | --- |
| <img src="assets/navigation.png" width="255" alt="顶部会话标签和底部输入工具栏"> | <img src="assets/session-actions.png" width="255" alt="会话操作从整屏底部打开"> |

| 滚动到较早的消息 | 打字时的可见区域 |
| --- | --- |
| <img src="assets/scroll.png" width="255" alt="消息滚动后，输入框仍在原位"> | <img src="assets/keyboard.png" width="255" alt="模拟键盘展开后，草稿输入框贴着可见区域底边"> |

截图来自启用此扩展的 WebKit 手机视口，使用示例会话。键盘图仅展示模拟系统键盘上方的应用区域。手机菜单、键盘和滚动交互已在添加到主屏幕的 iPhone PWA 上测试。

<details>
<summary>更多截图：侧栏、工作区、分区、菜单末行和两级设置</summary>

<img src="docs/sidebar.png" width="215" alt="手机左侧栏"> <img src="docs/workspace.png" width="215" alt="工作区操作"> <img src="docs/section.png" width="215" alt="分区操作"> <img src="docs/session-scrolled.png" width="215" alt="滑到会话菜单末行">

<img src="docs/settings.png" width="215" alt="设置分组"> <img src="docs/settings-detail.png" width="215" alt="设置详情">

</details>

## English

Mobile UX is a frontend extension for CodexHost Web on phones. Switch sessions from the top bar, open actions from the sidebar, and scroll back through a conversation while the composer stays in reach. On iPhone, the composer follows the keyboard. Search for **Mobile UX** in the CodexHost extension marketplace to install it.
