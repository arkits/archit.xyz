document.addEventListener('DOMContentLoaded', function() {
  const blockcodes = document.querySelectorAll(".highlight code[data-lang]");

  for (const bc of blockcodes) {
    const block = bc.closest(".highlight");
    const title = document.createElement("div");
    title.classList.add("code-title");

    const lang = document.createElement("span");
    lang.classList.add("code-lang");
    lang.textContent = bc.dataset.lang;
    title.append(lang);

    if (navigator.clipboard) {
      const button = document.createElement("button");
      button.type = "button";
      button.classList.add("copy-button");
      button.textContent = "copy";
      button.addEventListener("click", function() {
        navigator.clipboard.writeText(bc.innerText.replace(/\n$/, "")).then(function() {
          button.textContent = "copied";
          button.classList.add("is-copied");
          setTimeout(function() {
            button.textContent = "copy";
            button.classList.remove("is-copied");
          }, 1200);
        });
      });
      title.append(button);
    }

    block.prepend(title);
  }
});
