/**
 * QuickMart Shared Responsive Layout System
 *
 * Adapts the single codebase cleanly across:
 * - Small phones (< 480px)
 * - Large phones (480px - 767px)
 * - Tablets (768px - 1023px)
 * - Laptops & Desktops (>= 1024px)
 * - Portrait & landscape orientations + live browser resizing
 */

import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

export const MAX_CONTENT_WIDTH = 1200;

export type DeviceBreakpoint = 'small-phone' | 'large-phone' | 'tablet' | 'desktop';

export interface ResponsiveLayoutMetrics {
  viewportWidth: number;
  viewportHeight: number;
  breakpoint: DeviceBreakpoint;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isWideNav: boolean;
  isLandscape: boolean;
  contentWidth: number;
  horizontalPadding: number;
  productColumns: number;
  categoryColumns: number;
  productCardWidth: number;
  bannerWidth: number;
  categoryTileWidth: number;
}

export const computeResponsiveMetrics = (
  viewportWidth: number,
  viewportHeight: number
): ResponsiveLayoutMetrics => {
  const safeW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390;
  const safeH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 844;

  const breakpoint: DeviceBreakpoint =
    safeW >= 1024
      ? 'desktop'
      : safeW >= 768
      ? 'tablet'
      : safeW >= 480
      ? 'large-phone'
      : 'small-phone';

  const isMobile = safeW < 768;
  const isTablet = safeW >= 768 && safeW < 1024;
  const isDesktop = safeW >= 1024;
  const isWideNav = safeW >= 768;
  const isLandscape = safeW > safeH;

  const contentWidth = Math.min(safeW, MAX_CONTENT_WIDTH);
  const horizontalPadding = isWideNav ? 24 : 12;

  const productColumns =
    contentWidth >= 1024 ? 5 : contentWidth >= 768 ? 4 : contentWidth >= 560 ? 3 : 2;

  const categoryGrid = computeCategoryGridLayout(
    contentWidth - horizontalPadding * 2,
    safeW,
    10
  );
  const categoryColumns = categoryGrid.columns;

  const productGap = 10;
  const productContainerInner = contentWidth - horizontalPadding * 2 - 4;
  const rawCardWidth = Math.floor(
    (productContainerInner - (productColumns - 1) * productGap) / productColumns
  );
  const productCardWidth = Math.max(138, Math.min(235, rawCardWidth));

  const categoryTileWidth = categoryGrid.tileWidth;

  const bannerWidth = Math.max(280, Math.min(contentWidth - horizontalPadding * 2 - 4, 1148));

  return {
    viewportWidth: safeW,
    viewportHeight: safeH,
    breakpoint,
    isMobile,
    isTablet,
    isDesktop,
    isWideNav,
    isLandscape,
    contentWidth,
    horizontalPadding,
    productColumns,
    categoryColumns,
    productCardWidth,
    bannerWidth,
    categoryTileWidth,
  };
};

export const CATEGORY_GRID_GAP = 10;

export interface CategoryGridLayout {
  columns: number;
  tileWidth: number;
  gap: number;
}

/**
 * Computes responsive category column count and dynamic card width so every row
 * fits cleanly inside the measured container width with no right-side empty gap.
 */
export function computeCategoryGridLayout(
  availableWidth: number,
  viewportWidth: number,
  gap: number = CATEGORY_GRID_GAP
): CategoryGridLayout {
  const safeViewport = Math.max(240, viewportWidth || availableWidth || 360);
  const safeAvailable = Math.max(160, availableWidth || safeViewport);

  let columns =
    safeViewport >= 1500
      ? 7
      : safeViewport >= 1024
        ? 6
        : safeViewport >= 768
          ? 5
          : safeViewport >= 560
            ? 4
            : safeViewport >= 320
              ? 3
              : 2;

  const minReadableTileWidth = 72;
  const calcTileWidth = (cols: number) =>
    Math.floor((safeAvailable - (cols - 1) * gap - 0.5) / cols);

  while (columns > 2 && calcTileWidth(columns) < minReadableTileWidth) {
    columns -= 1;
  }

  return {
    columns,
    tileWidth: Math.max(minReadableTileWidth, calcTileWidth(columns)),
    gap,
  };
}

export const useResponsiveLayout = (): ResponsiveLayoutMetrics => {
  const { width, height } = useWindowDimensions();
  return useMemo(() => computeResponsiveMetrics(width, height), [width, height]);
};
