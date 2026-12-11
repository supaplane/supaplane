const styles = ["Markdown", "Terminal", "Field notes"];
const delay = 3050;

export function mountTitle() {
  const title = document.querySelector(".title-treatment");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let visible = false;
  let timer;

  function show(next) {
    index = next;
    title.dataset.style = styles[index].toLowerCase().replace(" ", "-");
  }
  function advance() {
    show((index + 1) % styles.length);
  }
  function sync() {
    clearInterval(timer);
    if (visible && !reduced.matches && !document.hidden) {
      timer = setInterval(advance, delay);
    }
  }
  if (!reduced.matches) show(Math.floor(Math.random() * styles.length));
  document.addEventListener("visibilitychange", sync);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(title);
  reduced.addEventListener("change", sync);
}
