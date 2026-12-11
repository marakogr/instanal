import { createContext } from 'react';
import {
  createDarkTheme,
  type BrandVariants,
  type Theme,
} from '@fluentui/react-components';

const instagramBlue: BrandVariants = {
  10: '#000000',
  20: '#041a2c',
  30: '#06243e',
  40: '#083050',
  50: '#0a3c62',
  60: '#0c4874',
  70: '#0e5486',
  80: '#0095f6',
  90: '#1aa1f8',
  100: '#33adf9',
  110: '#4cb8fa',
  120: '#66c3fb',
  130: '#80cefc',
  140: '#99d9fd',
  150: '#b3e3fe',
  160: '#ccedff',
};

const base = createDarkTheme(instagramBlue);

export const darkTheme: Theme = {
  ...base,
  fontFamilyBase:
    "'Onest', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  borderRadiusMedium: '8px',
  borderRadiusLarge: '12px',
  colorNeutralBackground1: '#141414',
  colorNeutralBackground2: '#141414',
  colorNeutralBackground3: '#1a1a1a',
  colorNeutralBackground4: '#1f1f1f',
  colorNeutralBackground5: '#2a2a2a',
  colorNeutralBackground6: '#333333',
  colorNeutralForeground1: '#f5f5f5',
  colorNeutralForeground2: '#a8a8a8',
  colorNeutralForeground3: '#737373',
  colorNeutralStroke1: '#363636',
  colorNeutralStroke2: '#262626',
  colorNeutralStroke3: '#1a1a1a',
  colorBrandBackground: '#0095f6',
  colorBrandBackgroundHover: '#1aa1f8',
  colorBrandForeground1: '#0095f6',
  colorBrandForegroundLink: '#0095f6',
  colorCompoundBrandBackground: '#f5f5f5',
  colorCompoundBrandBackgroundHover: '#e0e0e0',
  colorCompoundBrandForeground1: '#f5f5f5',
  colorSubtleBackground: 'transparent',
  colorSubtleBackgroundHover: '#1a1a1a',
  colorSubtleBackgroundPressed: '#262626',
  colorSubtleBackgroundSelected: '#262626',
  colorNeutralBackground1Hover: '#1a1a1a',
  colorNeutralBackground1Pressed: '#262626',
  colorNeutralBackground1Selected: '#262626',
  colorPaletteRedForeground1: '#ff3040',
  colorPaletteGreenForeground1: '#78de45',
};

export const chartColors = [
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
] as const;
export const ChartThemeContext = createContext(darkTheme);
