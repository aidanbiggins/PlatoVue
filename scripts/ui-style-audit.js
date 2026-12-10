#!/usr/bin/env node
/**
 * UI Style Audit Script
 *
 * Scans src/productivity-dashboard for UI styling violations:
 * 1. Inline style={{...}} with typography props (fontSize, fontWeight, color, letterSpacing, lineHeight)
 *    outside of common components
 * 2. Raw <h1>/<h2>/<h3> usage inside productivity-dashboard components
 *    (only allowed inside designated header components or V2 files with design tokens)
 * 3. stat-label/stat-value class definitions outside the shared theme CSS
 * 4. Hardcoded color values (#hex, rgb, rgba) outside theme files
 * 5. card-bespoke usage (should migrate to GlassPanel)
 *
 * V2 Design System:
 *   V2 components use Tailwind with design tokens (text-foreground, text-muted-foreground,
 *   bg-background, border-border, etc.). Raw h1/h2/h3 are allowed in V2 IF they use
 *   these design tokens. See docs/UI_AUDIT_EXCEPTIONS.md for details.
 *
 * Exit codes:
 *   0 - No violations found
 *   1 - Violations found
 */

const fs = require('fs');
const path = require('path');

// Configuration
const SRC_DIR = path.join(__dirname, '..', 'src', 'productivity-dashboard');
const COMMON_DIR = path.join(SRC_DIR, 'components', 'common');
const V2_DIR = path.join(SRC_DIR, 'components', 'v2');

// V2 design tokens - raw headers using these are compliant
const V2_DESIGN_TOKENS = [
  'text-foreground',
  'text-muted-foreground',
  'text-destructive',
  'text-success',
  'text-warning',
  'bg-background',
  'bg-muted',
  'border-border',
  'border-glass-border'
];

// Typography allowlist - files that legitimately need inline typography
// Common categories:
// 1. UI Primitives that DEFINE the typography system
// 2. Components with tooltip/chart-specific sizing
// 3. Modal/drawer components with complex layouts
//
// All exemptions must be documented in docs/UI_AUDIT_EXCEPTIONS.md
const ALLOWED_TYPOGRAPHY_FILES = [
  // UI Primitives that DEFINE the typography system
  'PageHeader.tsx',
  'SectionHeader.tsx',
  'StatLabel.tsx',
  'StatValue.tsx',
  'KPICard.tsx',
  'AnimatedNumber.tsx',
  'HeadingsV2.tsx',
  // Core components that need dynamic typography
  'EmptyState.tsx',
  // Components with justified typography exceptions
  'PipelineHealthCard.tsx',     // Chart tooltips
  'SourceEffectivenessTabV2.tsx', // Recharts tooltips and chart labels
  // Drawer components with complex layouts
  'HMDetailDrawer.tsx',         // HM detail view
  'ReqDrilldownDrawer.tsx',     // Requisition drilldown
  'HelpDrawer.tsx',             // Help content
  'PreMortemDrawer.tsx',        // Pre-mortem analysis
  // Modal components
  'ClearDataConfirmationModal.tsx',
  'BenchmarkConfigModal.tsx',
  'StageMappingModal.tsx',
  // Banner/indicator components
  'CoverageBanner.tsx',
  'FilterActiveIndicator.tsx',
  // Chart utilities
  'ChartHelp.tsx',
  // Data display components
  'DataDrillDownModal.tsx',
  // Coverage/progress components
  'CoverageMapPanel.tsx',
  'ImportProgressModal.tsx',
];

// Files with explicit header exemptions - must be documented in UI_AUDIT_EXCEPTIONS.md
const ALLOWED_HEADER_FILES = [
  // UI Primitives that define headers
  'PageHeader.tsx',
  'SectionHeader.tsx',
  'HeadingsV2.tsx',
  // Components with documented exceptions
  'DataDrillDownModal.tsx',
  'EmptyState.tsx',  // Uses h3 for empty state title
  // Command center components (V2 design tokens in non-V2 path)
  'BottleneckPanelV2.tsx',
  'CommandCenterV2.tsx',
  'RequisitionsTableV2.tsx',
  'SectionCard.tsx',
  'TeamCapacityPanelV2.tsx',
  // V2 layout
  'AppLayoutV2.tsx',
  // V2 components with dynamic design token classes
  'SourceEffectivenessTabV2.tsx',  // h3 uses text-destructive/text-success via variable
  // Pipeline health (non-V2 path, uses text-foreground)
  'PipelineHealthCard.tsx',
  // Export/print components (markdown-to-HTML conversion)
  'ExecBriefModal.tsx',
  // V2 design system components are handled separately via V2_DESIGN_TOKENS check
];

const ALLOWED_STAT_CLASS_FILES = [
  'dashboard-theme.css'
];

// Color allowlist - files that legitimately need raw colors
// Common categories:
// 1. Theme/config files
// 2. Chart-heavy components (data visualization)
// 3. Components with semantic status colors (good/warn/bad)
//
// All exemptions must be documented in docs/UI_AUDIT_EXCEPTIONS.md
const ALLOWED_COLOR_FILES = [
  // Theme and config files
  'dashboard-theme.css',
  'chartColors.ts',
  'navigation.css',
  'layout.css',
  // V2 chart components - data visualization colors
  'HMFrictionTabV2.tsx',        // HM latency charts with category colors
  'HiringManagersTabV2.tsx',    // HM dashboard charts
  'OverviewTabV2.tsx',          // Overview charts
  'RecruiterDetailTabV2.tsx',   // Recruiter performance charts
  'PipelineFunnelV2.tsx',       // Funnel chart colors
  'QualityTabV2.tsx',           // Quality metrics charts
  'SourceEffectivenessTabV2.tsx', // Source effectiveness charts
  'VelocityInsightsTabV2.tsx',  // Velocity decay charts
  'MiniChartsV2.tsx',           // Mini spark charts
  // Common components with legitimate color needs
  'CoverageBanner.tsx',         // Coverage status
  'ImportProgressModal.tsx',    // Progress colors
  'PipelineHealthCard.tsx',     // Pipeline health chart
  'UnifiedActionQueue.tsx',     // Action queue status colors
  'FilterActiveIndicator.tsx',  // Filter state
  // Modal components
  'BenchmarkConfigModal.tsx',
  'StageMappingModal.tsx',
  'ClearDataConfirmationModal.tsx',
  // Data display components
  'HelpDrawer.tsx',
  'PreMortemDrawer.tsx',
  'HMDetailDrawer.tsx',
  'ReqDrilldownDrawer.tsx',
  // Common UI components
  'ChartHelp.tsx',
  'DataDrillDownModal.tsx',
  // Print/export components (require explicit colors for PDF output)
  'ExecBriefModal.tsx',
];

// Files allowed to use card-bespoke
// card-bespoke IS part of the V1 design system (defined in dashboard-theme.css)
// Only allow in components where it's being actively used as the standard card style
const ALLOWED_CARD_BESPOKE_FILES = [
  'PipelineHealthCard.tsx',     // Pipeline visualization card
];

// Typography properties to check for in inline styles
const TYPOGRAPHY_PROPS = ['fontSize', 'fontWeight', 'letterSpacing', 'lineHeight'];

// Patterns
const INLINE_STYLE_REGEX = /style=\{\{([^}]+)\}\}/g;
const RAW_HEADER_REGEX = /<h([123])([^>]*)>/g;
const STAT_CLASS_DEF_REGEX = /\.stat-(label|value)\s*\{/g;
const HARDCODED_COLOR_REGEX = /#[0-9a-fA-F]{3,8}\b|rgb\s*\(|rgba\s*\(/g;
const CARD_BESPOKE_REGEX = /className=["'][^"']*card-bespoke[^"']*["']/g;
// Pattern to detect font-medium text-foreground without a size class (text-sm, text-xs, etc.)
const FONT_SIZE_MISSING_REGEX = /font-medium\s+text-foreground|text-foreground\s+font-medium/g;

// Rule 7: Hardcoded Tailwind color classes in V2 files
// These bypass the theme system and break in light/dark mode switching.
// Allowed exceptions: gradient fills (from-cyan-*, to-emerald-*, etc.) which are decorative.
const HARDCODED_TAILWIND_COLOR_REGEX = /\b(?:text|bg|border|ring)-(?:red|amber|orange|yellow|emerald|green|teal|cyan|blue|indigo|violet|purple|pink|slate|gray|zinc|neutral|stone|white)[-/]/g;
// Gradient fills are decorative and exempt (bar charts, progress indicators)
const GRADIENT_FILL_CONTEXT_REGEX = /\b(?:from|to|via)-(?:red|amber|orange|yellow|emerald|green|teal|cyan|blue|indigo|violet|purple|pink|slate|gray|zinc|neutral|stone)[-/]/;
// Files with justified Tailwind color exceptions (chart components, gradient decorations)
const ALLOWED_TAILWIND_COLOR_FILES = [
  // Chart components with data visualization colors
  'HMFrictionTabV2.tsx',
  'HiringManagersTabV2.tsx',
  'OverviewTabV2.tsx',
  'RecruiterDetailTabV2.tsx',
  'PipelineFunnelV2.tsx',
  'QualityTabV2.tsx',
  'SourceEffectivenessTabV2.tsx',
  'VelocityInsightsTabV2.tsx',
  'MiniChartsV2.tsx',
  // Print/export with explicit colors for PDF
  'ExecBriefModal.tsx',
];

// Rule 8: One focus marker. Every interactive element draws the kit's ring
// (focus-visible:ring-2 focus-visible:ring-ring/50 outline-none): a ring with
// no alpha, or a focus outline, draws a different marker from its neighbours.
// Table rows keep an inset outline (a ring on a <tr> is not painted by every
// browser), so the two row components are allowed it.
const FOCUS_RING_NO_ALPHA_REGEX = /focus-visible:(?:ring|outline)-ring(?![\/\w-])/;
const FOCUS_OUTLINE_REGEX = /focus-visible:outline(?!-none)(?![\w-]*-none)\b/;
const ALLOWED_FOCUS_OUTLINE_FILES = ['DataTableV2.tsx', 'BespokeTable.tsx'];

// Rule 9: one panel header. Outside Command Center a panel's header is
// SectionHeaderV2 (PanelTitle, optional 16px muted icon, subtitle under the
// title, actions right). A PanelTitle or SectionTitle sitting in a hand-built
// `border-b` header is a second dialect of it. Files listed here still have
// one and belongs to another wave's owner (named beside it); remove each once
// converted, never add a file.
const PANEL_HEADER_PENDING = [];
// MobileNavV2's header is the phone app bar, not a panel header.
const PANEL_HEADER_FILES_EXEMPT = ['SectionHeaderV2.tsx', 'HeadingsV2.tsx', 'MobileNavV2.tsx'];

// Rule 10: one view switch. A value or view picker is Segmented at its one
// height (SEGMENTED_OPTION: 28px on a 32px track, `size="sm"` only in a
// chart panel's header). V2 has no role="tablist" underline tabs and no height
// override on a Segmented's buttons. Files listed here still carry one (a
// file owned elsewhere); remove each once fixed, never add a file.
const SEGMENTED_OVERRIDE_PENDING = [];
// The role detail's section switch swaps whole panels, so it carries the
// WAI-ARIA tabs roles (arrow keys, tabpanel) while keeping the Segmented look.
const TABLIST_FILES_EXEMPT = ['OpenReqDetail.tsx'];
const SEGMENTED_HEIGHT_OVERRIDE_REGEX = /\[&>button\]:(?:[a-z]+:)?h-|<Segmented\b[^>]*className="[^"]*(?:^|[\s"])(?:[a-z]+:)?h-\d/;

let violations = [];

/**
 * Check if a file is in the allowed list for a specific rule
 */
function isAllowedFile(filePath, allowedFiles) {
  const fileName = path.basename(filePath);
  return allowedFiles.includes(fileName);
}

/**
 * Check if a file is in the V2 components directory
 */
function isV2Component(filePath) {
  return filePath.includes(path.sep + 'v2' + path.sep) || filePath.includes('/v2/');
}

/**
 * Check if a file is in the _legacy directory
 */
function isLegacyComponent(filePath) {
  return filePath.includes(path.sep + '_legacy' + path.sep) || filePath.includes('/_legacy/');
}

/**
 * Check if a header tag uses V2 design tokens
 */
function headerUsesV2Tokens(tagAttributes) {
  return V2_DESIGN_TOKENS.some(token => tagAttributes.includes(token));
}

/**
 * Check if a file is in the common components directory
 */
function isInCommonDir(filePath) {
  return filePath.startsWith(COMMON_DIR);
}

/**
 * Parse inline style and check for typography props
 */
function hasTypographyProps(styleContent) {
  return TYPOGRAPHY_PROPS.some(prop => {
    const camelCaseRegex = new RegExp(`\\b${prop}\\s*:`);
    return camelCaseRegex.test(styleContent);
  });
}

/**
 * Scan a file for violations
 */
function scanFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const relativePath = path.relative(process.cwd(), filePath);
  const fileName = path.basename(filePath);
  const ext = path.extname(filePath);
  const isV2 = isV2Component(filePath);
  const isLegacy = isLegacyComponent(filePath);

  // Skip _legacy components - they're explicitly fenced off
  if (isLegacy) {
    return;
  }

  // Only scan TSX/JSX files for inline styles and headers
  if (ext === '.tsx' || ext === '.jsx') {
    lines.forEach((line, index) => {
      const lineNum = index + 1;

      // Rule 1: Check for inline typography styles (skip allowed files)
      if (!isAllowedFile(filePath, ALLOWED_TYPOGRAPHY_FILES)) {
        const styleMatches = line.matchAll(INLINE_STYLE_REGEX);
        for (const match of styleMatches) {
          const styleContent = match[1];
          if (hasTypographyProps(styleContent)) {
            violations.push({
              type: 'INLINE_TYPOGRAPHY',
              file: relativePath,
              line: lineNum,
              content: line.trim().substring(0, 100),
              message: 'Inline typography styling detected. Use StatLabel/StatValue or CSS classes instead.'
            });
          }
        }
      }

      // Rule 2: Check for raw h1/h2/h3 tags
      // V2 components: Allow if using design tokens
      // Non-V2 components: Only allow in designated files
      if (!isAllowedFile(filePath, ALLOWED_HEADER_FILES)) {
        const headerMatches = [...line.matchAll(RAW_HEADER_REGEX)];
        for (const match of headerMatches) {
          const tagAttributes = match[2] || '';

          // For V2 components, allow headers that use design tokens
          if (isV2 && headerUsesV2Tokens(tagAttributes)) {
            continue; // Compliant V2 header
          }

          // For V2 components with headers NOT using tokens, or non-V2 components
          violations.push({
            type: 'RAW_HEADER',
            file: relativePath,
            line: lineNum,
            content: line.trim().substring(0, 100),
            message: isV2
              ? 'Raw header without design tokens. Use text-foreground/text-muted-foreground classes.'
              : 'Raw <h1>/<h2>/<h3> tag detected. Use PageHeader or SectionHeader instead.'
          });
        }
      }

      // Rule 4: Check for hardcoded colors outside allowed files
      if (!isAllowedFile(filePath, ALLOWED_COLOR_FILES)) {
        // Only check style attributes and color-related props
        if (line.includes('style=') || line.includes('color') || line.includes('background') || line.includes('fill') || line.includes('stroke')) {
          const colorMatches = line.match(HARDCODED_COLOR_REGEX);
          if (colorMatches) {
            // Filter out common false positives
            const realColors = colorMatches.filter(match => {
              // Skip if it looks like an ID or hash (7+ chars without rgb)
              if (match.startsWith('#') && match.length > 8) return false;
              // Skip if in a non-style context
              if (line.includes('id=') && line.includes(match)) return false;
              return true;
            });
            if (realColors.length > 0) {
              violations.push({
                type: 'HARDCODED_COLOR',
                file: relativePath,
                line: lineNum,
                content: line.trim().substring(0, 100),
                message: `Hardcoded color (${realColors[0]}) detected. Use CSS variables or Tailwind tokens.`
              });
            }
          }
        }
      }

      // Rule 5: Check for card-bespoke usage
      if (!isAllowedFile(filePath, ALLOWED_CARD_BESPOKE_FILES)) {
        if (CARD_BESPOKE_REGEX.test(line)) {
          violations.push({
            type: 'CARD_BESPOKE',
            file: relativePath,
            line: lineNum,
            content: line.trim().substring(0, 100),
            message: 'card-bespoke class detected. Migrate to glass-panel or Card component.'
          });
          // Reset regex lastIndex
          CARD_BESPOKE_REGEX.lastIndex = 0;
        }
      }

      // Rule 6: Check for font-medium text-foreground without explicit size class
      // V2 components should always include text-sm, text-xs, etc. for consistency
      if (isV2) {
        if (FONT_SIZE_MISSING_REGEX.test(line)) {
          // Check if line already has a size class
          const hasSizeClass = /text-(micro|caption|xs|sm|base|lg|xl|2xl|3xl)/.test(line);
          if (!hasSizeClass) {
            violations.push({
              type: 'FONT_SIZE_MISSING',
              file: relativePath,
              line: lineNum,
              content: line.trim().substring(0, 100),
              message: 'font-medium text-foreground without explicit size class. Add text-sm for table/list content.'
            });
          }
          // Reset regex lastIndex
          FONT_SIZE_MISSING_REGEX.lastIndex = 0;
        }
      }

      // Rule 7: Check for hardcoded Tailwind color classes in V2 files
      // These bypass the design token system and break light/dark mode.
      if (isV2 && !isAllowedFile(filePath, ALLOWED_TAILWIND_COLOR_FILES)) {
        const twColorMatches = line.match(HARDCODED_TAILWIND_COLOR_REGEX);
        if (twColorMatches) {
          // Filter out gradient fill contexts (from-*, to-*, via-*) which are decorative
          const isGradientLine = GRADIENT_FILL_CONTEXT_REGEX.test(line);
          // Filter matches that are actually gradient prefixes on the same line
          const nonGradientMatches = isGradientLine
            ? twColorMatches.filter(m => {
                // If the line is a gradient context, only flag text-/bg-/border-/ring- matches
                // that aren't part of a gradient declaration
                return !line.includes('bg-gradient') || /^(?:text|ring)-/.test(m);
              })
            : twColorMatches;

          // Also filter out matches in comments
          const trimmedLine = line.trim();
          const isComment = trimmedLine.startsWith('//') || trimmedLine.startsWith('*') || trimmedLine.startsWith('/*');

          if (!isComment && nonGradientMatches.length > 0) {
            violations.push({
              type: 'HARDCODED_TAILWIND_COLOR',
              file: relativePath,
              line: lineNum,
              content: line.trim().substring(0, 120),
              message: `Hardcoded Tailwind color (${nonGradientMatches[0]}) in V2 file. Use semantic tokens: text-destructive, text-warning, text-success, text-info, bg-destructive-subtle, etc.`
            });
          }
        }
      }
    });
  }

  // Rules 9 and 10 (V2 only)
  if ((ext === '.tsx' || ext === '.jsx') && isV2) {
    lines.forEach((line, index) => {
      const trimmedLine = line.trim();
      if (trimmedLine.startsWith('//') || trimmedLine.startsWith('*') || trimmedLine.startsWith('/*')) return;
      if (!PANEL_HEADER_FILES_EXEMPT.includes(fileName) && !PANEL_HEADER_PENDING.includes(fileName)) {
        const before = (n) => lines.slice(Math.max(0, index - n), index).join('\n');
        // `border-b` the class, not the start of `border-border`.
        const rule = /(?:^|[\s"'`])border-b(?:[\s"'`/]|$)/;
        if ((/<PanelTitle\b/.test(line) && (rule.test(line) || rule.test(before(3))))
          || (/<SectionTitle\b/.test(line) && (rule.test(line) || rule.test(before(2))))) {
          violations.push({
            type: 'PANEL_HEADER',
            file: relativePath,
            line: index + 1,
            content: trimmedLine.substring(0, 120),
            message: 'Hand-built panel header. Use SectionHeaderV2 (title, optional icon, subtitle, actions).'
          });
        }
      }
      if (/role="tablist"/.test(line) && !TABLIST_FILES_EXEMPT.includes(fileName)) {
        violations.push({
          type: 'SEGMENTED',
          file: relativePath,
          line: index + 1,
          content: trimmedLine.substring(0, 120),
          message: 'role="tablist" in V2. A view switch is Segmented (counts in the labels).'
        });
      }
      if (!SEGMENTED_OVERRIDE_PENDING.includes(fileName) && SEGMENTED_HEIGHT_OVERRIDE_REGEX.test(line)) {
        violations.push({
          type: 'SEGMENTED',
          file: relativePath,
          line: index + 1,
          content: trimmedLine.substring(0, 120),
          message: 'Height override on a Segmented. Its one desktop height is SEGMENTED_OPTION (md); sm only in a chart panel header.'
        });
      }
    });
  }

  // Rule 8: one focus marker (V2 and the shared common components)
  if ((ext === '.tsx' || ext === '.jsx') && (isV2 || isInCommonDir(filePath))) {
    lines.forEach((line, index) => {
      const trimmedLine = line.trim();
      if (trimmedLine.startsWith('//') || trimmedLine.startsWith('*') || trimmedLine.startsWith('/*')) return;
      if (FOCUS_RING_NO_ALPHA_REGEX.test(line)) {
        violations.push({
          type: 'FOCUS_MARKER',
          file: relativePath,
          line: index + 1,
          content: trimmedLine.substring(0, 120),
          message: 'Focus ring without alpha. Use the kit string: focus-visible:ring-2 focus-visible:ring-ring/50 outline-none.'
        });
      } else if (!isAllowedFile(filePath, ALLOWED_FOCUS_OUTLINE_FILES) && FOCUS_OUTLINE_REGEX.test(line)) {
        violations.push({
          type: 'FOCUS_MARKER',
          file: relativePath,
          line: index + 1,
          content: trimmedLine.substring(0, 120),
          message: 'Focus outline instead of the ring. Use the kit string: focus-visible:ring-2 focus-visible:ring-ring/50 outline-none.'
        });
      }
    });
  }

  // Rule 3: Check for stat-label/stat-value class definitions in CSS
  if (ext === '.css') {
    if (!isAllowedFile(filePath, ALLOWED_STAT_CLASS_FILES)) {
      lines.forEach((line, index) => {
        const lineNum = index + 1;
        const classMatches = line.matchAll(STAT_CLASS_DEF_REGEX);
        for (const match of classMatches) {
          violations.push({
            type: 'STAT_CLASS_DEF',
            file: relativePath,
            line: lineNum,
            content: line.trim().substring(0, 100),
            message: 'stat-label/stat-value class definition outside shared theme. Consolidate to dashboard-theme.css.'
          });
        }
      });
    }
  }
}

/**
 * Recursively scan a directory
 */
function scanDirectory(dirPath) {
  if (!fs.existsSync(dirPath)) {
    console.error(`Directory not found: ${dirPath}`);
    return;
  }

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      // Skip node_modules and test directories
      if (entry.name !== 'node_modules' && entry.name !== '__tests__') {
        scanDirectory(fullPath);
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      if (['.tsx', '.jsx', '.css'].includes(ext)) {
        scanFile(fullPath);
      }
    }
  }
}

/**
 * Print the report
 */
function printReport() {
  console.log('\n========================================');
  console.log('  UI STYLE AUDIT REPORT');
  console.log('========================================\n');

  if (violations.length === 0) {
    console.log('\u2705 No violations found!\n');
    console.log('All UI styling follows the design system guidelines.\n');
    console.log('Design Systems:');
    console.log('  - V1 (legacy): Uses PageHeader, SectionHeader, StatLabel, StatValue');
    console.log('  - V2 (current): Uses Tailwind with tokens (text-foreground, etc.)\n');
    return 0;
  }

  console.log(`\u274C Found ${violations.length} violation(s):\n`);

  // Group by type
  const byType = {};
  violations.forEach(v => {
    if (!byType[v.type]) byType[v.type] = [];
    byType[v.type].push(v);
  });

  // Print by type
  const typeLabels = {
    'INLINE_TYPOGRAPHY': 'Inline Typography Styles',
    'RAW_HEADER': 'Raw Header Tags',
    'STAT_CLASS_DEF': 'Stat Class Definitions Outside Theme',
    'HARDCODED_COLOR': 'Hardcoded Color Values',
    'CARD_BESPOKE': 'Legacy card-bespoke Usage',
    'FONT_SIZE_MISSING': 'Missing Explicit Font Size in V2',
    'HARDCODED_TAILWIND_COLOR': 'Hardcoded Tailwind Colors in V2 (use semantic tokens)',
    'FOCUS_MARKER': 'Focus marker off the kit ring (one ring for every control)',
    'PANEL_HEADER': 'Hand-built panel header (use SectionHeaderV2)',
    'SEGMENTED': 'View switch off the Segmented standard (tablist, or a height override)'
  };

  for (const [type, items] of Object.entries(byType)) {
    console.log(`\n--- ${typeLabels[type] || type} (${items.length}) ---\n`);

    items.forEach(v => {
      console.log(`  ${v.file}:${v.line}`);
      console.log(`    ${v.message}`);
      console.log(`    > ${v.content}`);
      console.log('');
    });
  }

  console.log('----------------------------------------');
  console.log(`Total: ${violations.length} violation(s)`);
  console.log('----------------------------------------\n');
  console.log('To fix these violations:');
  console.log('  1. Replace inline typography styles with StatLabel/StatValue or Tailwind classes');
  console.log('  2. For V2: Use text-foreground/text-muted-foreground on headers');
  console.log('  3. For V1: Use PageHeader or SectionHeader components');
  console.log('  4. Replace hardcoded colors with CSS variables or Tailwind tokens');
  console.log('  5. Replace card-bespoke with glass-panel or Card component');
  console.log('  6. Add explicit text-sm to font-medium text-foreground for table/list content');
  console.log('  7. Replace hardcoded Tailwind colors (text-red-400, bg-slate-800) with semantic tokens\n');
  console.log('See docs/UI_AUDIT_EXCEPTIONS.md for exception documentation.\n');

  return 1;
}

// Main
console.log('Scanning src/productivity-dashboard for UI style violations...\n');
scanDirectory(SRC_DIR);
const exitCode = printReport();
process.exit(exitCode);
