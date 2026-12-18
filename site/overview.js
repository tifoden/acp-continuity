const figure = document.querySelector(".signal");
let visible = false;
function syncFlow() {
  figure.classList.toggle("flowing", visible && !document.hidden);
}
const observer = new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  syncFlow();
});
observer.observe(figure);
document.addEventListener("visibilitychange", syncFlow);
for (const row of document.querySelectorAll(".record"))
  row.addEventListener("toggle", () => {
    if (row.open)
      for (const other of document.querySelectorAll(".record"))
        if (other !== row) other.open = false;
  });
