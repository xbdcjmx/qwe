"use client";

/** UI 组件：渲染skiplink界面与交互。 */
export function SkipLink() {
  return (
    <a
      href="#main-content"
      className="skip-link"
      onClick={(event) => {
        const main = document.getElementById("main-content");
        if (!main) return;
        event.preventDefault();
        main.focus();
        main.scrollIntoView({ block: "start" });
        if (window.history.replaceState) {
          window.history.replaceState(null, "", "#main-content");
        }
      }}
    >
      跳到主要内容
    </a>
  );
}