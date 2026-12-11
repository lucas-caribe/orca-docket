// Maps extensionless relative imports (as the plugin's TypeScript writes them) to `.ts` files.
export async function resolve(specifier, context, next) {
  if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
    try {
      return await next(`${specifier}.ts`, context)
    } catch {}
  }
  return next(specifier, context)
}
