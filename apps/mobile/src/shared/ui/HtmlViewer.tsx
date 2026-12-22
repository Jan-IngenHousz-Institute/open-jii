import React from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

interface HtmlViewerProps {
  htmlContent: string;
  scrollEnabled?: boolean;
  showsVerticalScrollIndicator?: boolean;
  showsHorizontalScrollIndicator?: boolean;
}

function normalizeQuillLists(html: string) {
  if (!html) return html;

  let updated = html.replace(/<ol>([\s\S]*?)<\/ol>/g, (match) => {
    if (match.includes('data-list="bullet"')) {
      return match
        .replace(/<ol>/g, "<ul>")
        .replace(/<\/ol>/g, "</ul>")
        .replace(/ data-list="bullet"/g, "");
    }
    return match;
  });

  updated = updated.replace(/ data-list="ordered"/g, "");

  return updated;
}

// Approved exception: WebView renders raw HTML outside the NativeWind view
// tree, so CSS colors must be injected as a string. See docs/styling.md.
export function HtmlViewer({
  htmlContent,
  scrollEnabled = true,
  showsVerticalScrollIndicator = true,
  showsHorizontalScrollIndicator = false,
}: HtmlViewerProps) {
  // The page stays transparent, so the surface around the WebView shows through.
  const colors = useThemeColors();

  const normalizedContent = normalizeQuillLists(htmlContent);

  const fullHtmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <style>
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          font-size: 18px;
          margin: 0;
          background-color: transparent;
          color: ${colors.foreground};
          line-height: 1.6;
        }
        h1 { font-size: 1.85em; margin: 16px 0 8px 0; font-weight: 600; }
        h2 { font-size: 1.54em; margin: 16px 0 8px 0; font-weight: 600; }
        h3 { font-size: 1.31em; margin: 16px 0 8px 0; font-weight: 600; }
        h4 { font-size: 1.15em; margin: 16px 0 8px 0; font-weight: 600; }
        h5 { font-size: 1em;    margin: 16px 0 8px 0; font-weight: 600; }
        h6 { font-size: 0.85em; margin: 16px 0 8px 0; font-weight: 600; }
        p {
          margin: 8px 0;
        }
        body > :first-child { margin-top: 0; }
        ul, ol {
          margin: 8px 0;
          padding-left: 24px;
        }
        li {
          margin: 4px 0;
        }
        code {
          background-color: ${colors.muted};
          padding: 2px 6px;
          border-radius: 4px;
          font-family: 'SF Mono', Monaco, 'Cascadia Code', 'Roboto Mono', Consolas, 'Courier New', monospace;
          font-size: 0.92em;
        }
        blockquote {
          border-left: 4px solid ${colors.border};
          margin: 16px 0;
          padding: 8px 16px;
          background-color: ${colors.muted};
        }
        a {
          color: ${colors.primary};
          text-decoration: none;
        }
        a:hover {
          text-decoration: underline;
        }
        strong {
          font-weight: 600;
        }
        em {
          font-style: italic;
        }
        u {
          text-decoration: underline;
        }
      </style>
    </head>
    <body>
      ${normalizedContent}
    </body>
    </html>
  `;

  return (
    <View className="flex-1">
      <WebView
        source={{ html: fullHtmlContent }}
        style={{ flex: 1, backgroundColor: "transparent" }}
        opaque={false}
        scrollEnabled={scrollEnabled}
        showsVerticalScrollIndicator={showsVerticalScrollIndicator}
        showsHorizontalScrollIndicator={showsHorizontalScrollIndicator}
        javaScriptEnabled={false}
        domStorageEnabled={false}
        nestedScrollEnabled={true}
        bounces={false}
        overScrollMode="never"
        onShouldStartLoadWithRequest={() => true}
        startInLoadingState={false}
        scalesPageToFit={false}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
      />
    </View>
  );
}
