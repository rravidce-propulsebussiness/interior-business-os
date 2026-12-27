/* eslint-disable @next/next/no-img-element -- Bundled views use Android's authorized local image response, without the Next server optimizer. */
export default function Image({ src, alt = '', ...options }) {
  const { fill, priority, loading, style, ...props } = options;
  for (const key of [
    'unoptimized',
    'quality',
    'placeholder',
    'blurDataURL',
    'loader',
    'onLoadingComplete',
  ])
    delete props[key];
  const source =
    typeof src === 'string' ? src : (src?.src ?? src?.default?.src);
  return (
    <img
      {...props}
      src={source}
      alt={alt}
      loading={priority ? 'eager' : (loading ?? 'lazy')}
      style={
        fill
          ? {
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              ...style,
            }
          : style
      }
    />
  );
}
