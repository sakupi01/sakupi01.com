// The theme toggle for the static sites (studio, talks). They take the header's
// markup and styles from here but cannot run the Astro sites' bundled script
// (packages/layout, setupThemeToggle), so this file does the same job: the
// same storage key, the same classes.
//
// Load it from <head> with a plain <script src>, so the theme is applied
// before the page is painted.
(() => {
  const STORAGE_KEY = "theme";
  const systemPrefersDark = window.matchMedia("(prefers-color-scheme: dark)");

  const currentTheme = () =>
    localStorage.getItem(STORAGE_KEY) ??
    (systemPrefersDark.matches ? "dark" : "light");

  const applyTheme = (theme) => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document
      .getElementById("themeToggle")
      ?.classList.toggle("theme-toggle--toggled", theme === "light");
  };

  applyTheme(currentTheme());

  // Follow the system until the visitor has chosen a theme.
  systemPrefersDark.addEventListener("change", () => {
    applyTheme(currentTheme());
  });

  document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.getElementById("themeToggle");
    if (!toggle) return;
    // The button did not exist when the theme was first applied. Its icon
    // takes the theme's shape at once: the morph is for a click.
    toggle.style.setProperty("--duration", "0ms");
    applyTheme(currentTheme());
    requestAnimationFrame(() => {
      requestAnimationFrame(() => toggle.style.removeProperty("--duration"));
    });
    toggle.addEventListener("click", () => {
      const next = document.documentElement.classList.contains("dark")
        ? "light"
        : "dark";
      localStorage.setItem(STORAGE_KEY, next);
      applyTheme(next);
    });
  });
})();
