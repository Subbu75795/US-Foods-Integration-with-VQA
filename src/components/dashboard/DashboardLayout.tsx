import React, { useEffect, useState } from 'react';

interface DashboardLayoutProps {
  isMuted: boolean;
  children: React.ReactNode;
}

const COMMON_HEADER_HEIGHT = 64;

const DashboardLayout: React.FC<DashboardLayoutProps> = ({
  isMuted,
  children,
}) => {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const calculateScale = () => {
      const baseWidth = 1440; // Design base width
      const currentWidth = window.innerWidth;
      // Only scale UP for large screens; small screens use scroll instead
      const newScale = currentWidth >= baseWidth ? currentWidth / baseWidth : 1;
      setScale(newScale);
    };

    calculateScale();
    window.addEventListener('resize', calculateScale);
    return () => window.removeEventListener('resize', calculateScale);
  }, []);

  const isLargeScreen = scale > 1;
  const containerStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: '#0d1117',
    // Large screens: scale-based sizing; small screens: fixed min-width for scroll
    ...(isLargeScreen ? {
      height: `calc(${100 / scale}vh - ${20 / scale}px)`,
      overflow: 'hidden',
      transformOrigin: 'top left',
      transform: `scale(${scale})`,
      width: `${100 / scale}%`,
      paddingBottom: '49px',
    } : {
      // Small screen: definite height preserves internal flex chains, min-width causes body scroll
      height: 'calc(100vh - 20px)',
      minWidth: '1440px',
      overflow: 'auto',
    }),
  };

  const headerStyle = {
    flexShrink: 0,
  };

  const contentAreaStyle = {
    flex: 1,
    overflow: 'auto',
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column' as const,
  };

  const gridStyle = {
    flex: 1,
    display: 'grid',
    gridTemplateColumns: 'repeat(12, 1fr)',
    gridTemplateRows: '1fr',
    gap: '8px',
    padding: '8px',
    alignItems: 'stretch',
    overflow: 'auto',
  };

  const indicatorStyle = {
    position: 'absolute' as const,
    bottom: '16px',
    right: '16px',
    backgroundColor: '#dcfce7',
    color: '#15803d',
    padding: '6px 12px',
    borderRadius: '9999px',
    fontSize: '12px',
    fontWeight: '500',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    animation: 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
    zIndex: 10,
  };

  const dotStyle = {
    height: '8px',
    width: '8px',
    backgroundColor: '#22c55e',
    borderRadius: '50%',
    display: 'inline-block',
  };

  return (
    <div style={containerStyle}>

      {/* Content area */}
      <div style={contentAreaStyle}>
        <div style={gridStyle}>
          {children}

          {/* Voice Analysis Status Indicator */}
          {!isMuted && (
            <div style={indicatorStyle}>
              <span style={dotStyle}></span>
              Voice Analysis Active
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default DashboardLayout;
