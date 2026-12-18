const figure = document.querySelector(".signal");
const observer = new IntersectionObserver(([entry]) => {
  if (entry.isIntersecting) {
    figure.classList.add("draw");
    observer.disconnect();
  }
});
observer.observe(figure);
for (const row of document.querySelectorAll(".record"))
  row.addEventListener("toggle", () => {
    if (row.open)
      for (const other of document.querySelectorAll(".record"))
        if (other !== row) other.open = false;
  });
