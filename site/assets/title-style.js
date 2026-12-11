const styles = ["Markdown", "Terminal", "Field notes"];
const delay = 3050;

export function mountTitle() {
  const title = document.querySelector(".title-treatment");
  const button = title.querySelector("button");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let visible = false;
  let manual = false;
  let timer;

  function show(next) {
    index = next;
    title.dataset.style = styles[index].toLowerCase().replace(" ", "-");
    button.querySelector(".style-name").textContent = styles[index];
    button.setAttribute("aria-label", `Change title style. Current style: ${styles[index]}`);
  }
  function advance() {
    show((index + 1) % styles.length);
  }
  function sync() {
    clearInterval(timer);
    if (
      visible &&
      !manual &&
      !reduced.matches &&
      !document.hidden &&
      document.activeElement !== button
    ) {
      timer = setInterval(advance, delay);
    }
  }
  if (!reduced.matches) show(Math.floor(Math.random() * styles.length));
  button.addEventListener("click", () => {
    manual = true;
    sync();
    advance();
  });
  button.addEventListener("focus", sync);
  button.addEventListener("blur", sync);
  document.addEventListener("visibilitychange", sync);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(title);
  button.hidden = false;
  reduced.addEventListener("change", sync);
}
