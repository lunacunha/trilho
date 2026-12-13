// Vitest stand-in for `server-only`. Next.js handles `import "server-only"` itself (it fails
// the build if a Client Component imports the module); outside Next there is nothing to check.
export {};
