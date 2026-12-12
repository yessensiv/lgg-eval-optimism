const applySavedTheme = "try{if(localStorage.getItem('lgg-theme')==='light')document.documentElement.dataset.theme='light'}catch{}";

export function ThemeHead() {
  return <head><script dangerouslySetInnerHTML={{ __html: applySavedTheme }}/></head>;
}
