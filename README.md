# 移动端体验优化 · Mobile UX

在手机上打开 CodexHost 网页版，很多地方还是按桌面鼠标做的：键盘一弹就把页面顶歪，菜单和按钮小得不好点，关侧栏和面板得去够边角。这个扩展只在触屏手机上生效（iPhone 横屏打字也会跟着适配），把这几处别扭的地方改顺。

## 安装

在 CodexHost 插件市场搜索 **移动端体验优化** 或 **Mobile UX**，安装并启用后，重新打开手机网页或主屏幕 PWA 即可。

也可以到 [GitHub Releases](https://github.com/yuanruoyu515/codexhost-mobile-ux/releases) 下载最新扩展 ZIP，在 CodexHost 的本地安装入口导入。

## 改了哪些硌手的地方

用 iPhone 打开网页版打字，Safari 不会因为软键盘缩小布局视口，经常把顶栏顶出屏幕，或者干脆让键盘挡住输入框，横屏时更明显。装上扩展后，键盘升降期间页面逐帧贴合可视区域，竖屏和横屏下输入框都停在键盘上方，顶部会话标签暂时收起让位；翻看旧消息时顶栏和输入框留在原位，点输入框上方的箭头就能回到最新消息。

权限、模型、Harness、项目和 `+` 菜单原本是桌面小浮窗，点完还容易留一块悬停底色，改完后直接从按下的按钮处展开，行距也按手指放宽。顶栏、输入框、侧栏和右侧栏的小控件补足到 44pt 触控区，输入框保持 16px 防 Safari 自动放大，iOS 26 Safari 上的圆形按钮也不再被拉成方圆角。

侧栏以前把导入会话、MCP、技能鸭、远程访问、插件和角色竖着排成一长列，小屏手机上会话列表被挤到最底下，关侧栏还得去点右侧那条窄缝。把它们收成三列宫格之后，会话多露出一大截，在侧栏任意处左滑就能关掉，上下滚动和长按排序不受影响。

会话、工作区、分区的操作菜单改成从底部升起的面板，往下拉或点上方暗处就能收起，不用再找角落的小按钮。设置也拆成两级，先选分组再进详情，开关、分段选择和步进器换成 iOS 样式；在设置详情或叠加面板里用系统返回手势，只会退回上一级，不会一下全关。

装了 Codex Tabs 时，顶部标签栏在手机上改为原生横向滑动，滑起来不会误切会话或拖乱顺序。

| <img src="assets/menus.png" width="230" alt="弹出菜单从按下的按钮处展开"> | <img src="assets/sidebar.png" width="230" alt="侧栏三列快捷宫格与会话列表"> |
| :---: | :---: |
| <img src="assets/action-sheet.png" width="230" alt="从底部升起的工作区操作面板"> | <img src="assets/settings-dark.png" width="230" alt="深色模式下的两级设置详情"> |

截图采自 Playwright WebKit（iPhone 15 Pro 视口）加载本扩展的真实界面；软键盘贴合、iOS 26 圆角和主屏幕 PWA 交互以真机 iPhone 为准。

## English

CodexHost Web works on a phone out of the box, though a lot of it still assumes a desktop pointer: the iPhone keyboard shoves the page around, menus are tiny desktop popovers, and closing sheets or the sidebar means hunting for a small button or a thin strip of backdrop. This extension activates on touch phones (and keeps viewport pinning on for landscape iPhones) to fix those rough edges.

On iOS Safari, the soft keyboard doesn't shrink the layout; it pans the page, pushing the header out of view or covering the composer, especially in landscape. Mobile UX tracks `visualViewport` frame by frame while the keyboard slides, keeping the composer above the keyboard and stepping the session tabs out of the way while you type. Scrolling up through older messages keeps the header and composer in place, with a button right above the composer to jump back to the latest reply.

Pop-up menus (permissions, model, Harness, project, and `+`) grow out of the button you tapped with thumb-sized rows and no stuck hover state. Controls across the top bar, composer, sidebar, and right pane get 44pt touch targets, inputs stay at 16px so Safari won't zoom, and round buttons stay circles on iOS 26 Safari.

In the sidebar, Import, MCP, Skill Duck, Remote Access, Plugins, and Roles sit in a 3-column tile grid so the thread list isn't buried at the bottom. You can swipe the open sidebar away from anywhere on it without breaking vertical scrolling or long-press reorder. Session, workspace, and section actions open as bottom sheets you can pull down to dismiss or close by tapping the dimmed area above.

Settings splits into two levels (section list first, detail view second), with iOS-style switches, segmented controls, and steppers. System Back steps back one level (from a Settings section to the list, or from a stacked sheet to the one below) rather than closing the whole dialog, and pulling Settings down dismisses it. With Codex Tabs installed, the tab strip scrolls horizontally on touch without accidentally switching or dragging tabs.

### Install

Search for **Mobile UX** (or **移动端体验优化**) in the CodexHost plugin marketplace, install and enable it, then reopen CodexHost Web on your phone or home-screen PWA. You can also grab the zip from [GitHub Releases](https://github.com/yuanruoyu515/codexhost-mobile-ux/releases) and import it through CodexHost's local extension installer.
