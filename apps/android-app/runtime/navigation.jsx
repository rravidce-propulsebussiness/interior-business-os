export default function Link(props) {
  return <a {...props} />;
}
export function useRouter() {
  return {
    push: (url) => location.assign(url),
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
  return '/dashboard/quotations';
}
