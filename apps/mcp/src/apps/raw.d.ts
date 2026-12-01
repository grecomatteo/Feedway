/** A file of the views, read as text (Vite's `?raw`, the build's plugin of the same name). */
declare module '*.html?raw' {
  const text: string
  export default text
}
