(() => {
  const key = "remotePlayer:theme";
  const picker = document.getElementById("theme");
  let updated = false;

  function apply(value) {
    const theme = value === "light" || value === "dark" ? value : "system";
    document.documentElement.dataset.theme = theme;
    picker.value = theme;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[key]) return;
    updated = true;
    apply(changes[key].newValue);
  });
  chrome.storage.local.get(key).then(stored => {
    if (!updated) apply(stored[key]);
  });
  picker.addEventListener("change", () => {
    updated = true;
    apply(picker.value);
    chrome.storage.local.set({ [key]: picker.value });
  });
})();
