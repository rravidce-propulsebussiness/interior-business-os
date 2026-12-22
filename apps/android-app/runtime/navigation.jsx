export default function Link(props) {
  return <a {...props} />;
}
function route(url, replace) {
  if (
    window.dispatchEvent(
      new CustomEvent('business-route', {
        cancelable: true,
        detail: { url, replace },
      }),
    )
  ) {
    if (replace) location.replace(url);
    else location.assign(url);
  }
}
export function useRouter() {
  return {
    replace: (url) => route(url, true),
    push: (url) => route(url, false),
    refresh: () => {
      throw Error('Server navigation unavailable');
    },
  };
}
const online = async () => ({
  message: 'Open the online studio for custom brand pricing.',
});
export {
  online as previewConstructionPackage,
  online as saveCustomBrandQuote,
  online as createStudioQuotation,
};

export function usePathname() {
  return location.pathname === '/dashboard/device-quotation'
    ? '/dashboard/quotations'
    : location.pathname;
}
