// Themes type definition
export type Theme = "light" | "dark";

/**
 * Gets the initial theme from localStorage or system preference
 * @returns The initial theme ('light' or 'dark')
 */
export const getInitialTheme = (): Theme => {
  // Check if we're in a browser environment
  if (typeof window === "undefined") return "light";

  const savedTheme = localStorage.getItem("theme") as Theme | null;
  if (savedTheme) {
    return savedTheme;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
};

/**
 * Sets the theme in localStorage and updates DOM
 * @param theme The theme to set ('light' or 'dark')
 */
export const setTheme = (theme: Theme): void => {
  localStorage.setItem("theme", theme);
  document.documentElement.classList.toggle("dark", theme === "dark");

  const themeToggle = document.getElementById("themeToggle");
  themeToggle?.classList.toggle("theme-toggle--toggled", theme === "light");
};

/**
 * Initializes the theme from localStorage or system preference
 */
export const initializeTheme = (): void => {
  const savedTheme = localStorage.getItem("theme") as Theme | null;
  if (savedTheme) {
    setTheme(savedTheme);
  } else {
    const prefersDark = window.matchMedia(
      "(prefers-color-scheme: dark)"
    ).matches;
    setTheme(prefersDark ? "dark" : "light");
  }
};

let systemThemeWatched = false;

/**
 * Sets up the theme toggle functionality. Safe to call again after a
 * client-side navigation: it applies the theme to the new page and binds a
 * toggle button that has not been bound yet.
 */
export const setupThemeToggle = (): void => {
  // Initialize theme
  initializeTheme();

  // Listen for system theme changes
  if (!systemThemeWatched) {
    systemThemeWatched = true;
    window
      .matchMedia("(prefers-color-scheme: dark)")
      .addEventListener("change", (e) => {
        if (!localStorage.getItem("theme")) {
          setTheme(e.matches ? "dark" : "light");
        }
      });
  }

  // Get theme toggle button
  const themeToggle = document.getElementById("themeToggle");
  if (!themeToggle || themeToggle.dataset.themeToggle === "ready") return;
  themeToggle.dataset.themeToggle = "ready";

  const toggleAudio = new Audio("/sounds/light-dark-toggle.mp3");
  toggleAudio.volume = 0.4;
  toggleAudio.preload = "auto";

  // Toggle theme when button is clicked
  themeToggle.addEventListener("click", () => {
    const currentTheme = document.documentElement.classList.contains("dark")
      ? "dark"
      : "light";
    const newTheme = currentTheme === "dark" ? "light" : "dark";

    const soundEnabled = localStorage.getItem("soundEnabled") !== "false";

    if (soundEnabled) {
      toggleAudio
        .play()
        .catch((e) => console.warn("Audio playback failed:", e));
    }

    setTheme(newTheme);
  });
};
