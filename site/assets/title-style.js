const styles = ["Markdown", "Terminal", "Field notes"];
const delay = 2050;

export function mountTitle() {
  const title = document.querySelector(".title-treatment");
  const button = title.querySelector("button");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let timer;

  function advance() {
    index = (index + 1) % styles.length;
    title.dataset.style = styles[index].toLowerCase().replace(" ", "-");
    button.querySelector(".style-name").textContent = styles[index];
    button.setAttribute("aria-label", `Change title style. Current style: ${styles[index]}`);
  }
  function stop() {
    clearTimeout(timer);
  }
  function sample() {
    if (document.hidden || reduced.matches) return;
    advance();
    if (index < styles.length - 1) timer = setTimeout(sample, delay);
  }
  button.addEventListener("click", () => {
    stop();
    advance();
  });
  button.addEventListener("focus", stop);
  reduced.addEventListener("change", stop);
  document.addEventListener("visibilitychange", stop);
  new IntersectionObserver(([entry], observer) => {
    if (!entry.isIntersecting) stop();
    else if (!reduced.matches && !document.hidden && document.activeElement !== button) {
      timer = setTimeout(sample, delay);
      observer.disconnect();
    }
  }).observe(title);
  button.hidden = false;
}
