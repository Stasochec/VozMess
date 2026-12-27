import React from 'react';

interface LogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | number;
  variant?: 'icon-only' | 'full';
  className?: string;
  onDarkBackground?: boolean;
}

const sizes = { xs: 24, sm: 32, md: 40, lg: 52, xl: 68 };

export const Logo: React.FC<LogoProps> = ({
  size = 'md', variant = 'full', className = '', onDarkBackground,
}) => {
  const pixels = typeof size === 'number' ? size : sizes[size];
  return (
    <span className={`brand ${onDarkBackground ? 'brand-light' : ''} ${className}`}>
      <svg viewBox="0 0 40 40" width={pixels} height={pixels} fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M20 2C9.5 2 1.5 9.7 1.5 19.5c0 3.9 1.3 7.3 3.4 10.2L2.6 37c-.3 1.1.6 1.9 1.7 1.5l8.4-3.2c2.2 1 4.7 1.6 7.3 1.6 10.4 0 18.5-7.7 18.5-17.4S30.4 2 20 2Zm-9.8 10.4h5.3l4.8 11.5 5-11.5h5L22.5 29H18Z" />
      </svg>
      {variant === 'full' && <span>Vozduxan</span>}
    </span>
  );
};
