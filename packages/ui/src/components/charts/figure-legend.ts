import type { PlotlyHTMLElement } from "plotly.js";

interface PlotBounds {
  l: number;
  t: number;
  w: number;
  h: number;
}

interface OverflowingLegend {
  height: number;
  plot: PlotBounds;
}

export function getOverflowingLegend(graph: PlotlyHTMLElement): OverflowingLegend | undefined {
  // Plotly's full layout records the height before applying the scroll cap.
  const layout = (
    graph as PlotlyHTMLElement & {
      _fullLayout?: {
        _size: PlotBounds;
        showlegend?: boolean;
        legend?: { _height?: number; _effHeight?: number };
      };
    }
  )._fullLayout;
  const { _height, _effHeight } = layout?.legend ?? {};
  if (layout?.showlegend && _height && _effHeight && _height > _effHeight) {
    return { height: _height, plot: layout._size };
  }
}

export function expandFigureLegend(svg: Element, { height, plot }: OverflowingLegend): void {
  const legend = svg.querySelector(".infolayer .legend");
  const background = legend?.querySelector(".bg");
  const entries = legend?.querySelector(".scrollbox");
  const translate = legend
    ?.getAttribute("transform")
    ?.match(/translate\(([^,\s]+)[,\s]+([^\s)]+)\)/);
  if (!legend || !background || !entries || !translate) {
    throw new Error("Could not expand the chart legend.");
  }

  const width = Number(svg.getAttribute("width"));
  const chartHeight = Number(svg.getAttribute("height"));
  const legendWidth = Number(background.getAttribute("width"));
  const visibleHeight = Number(background.getAttribute("height"));
  const legendX = Math.max(0, Number(translate[1]));
  const legendY = Number(translate[2]);
  const borderWidth = Number(background.getAttribute("y")) * 2;
  const besideOrBelowPlot =
    legendX + legendWidth <= plot.l || legendX >= plot.l + plot.w || legendY >= plot.t + plot.h;
  const abovePlot = legendY + visibleHeight + borderWidth <= plot.t;

  // Keep the outside legend's edge by the plot fixed. An inside legend moves
  // below the chart so unrolling it cannot cover more of the data.
  const top = besideOrBelowPlot
    ? legendY
    : abovePlot
      ? legendY + visibleHeight - height + borderWidth
      : chartHeight + 8;
  const offset = Math.ceil(Math.max(0, -top));
  const figureWidth = Math.ceil(Math.max(width, legendX + legendWidth + borderWidth));
  const figureHeight = Math.ceil(Math.max(chartHeight, top + height) + offset);
  legend.remove();
  legend.setAttribute("transform", `translate(${legendX},${top + offset})`);
  background.setAttribute("height", String(height - borderWidth));
  entries.removeAttribute("clip-path");
  entries.removeAttribute("transform");
  legend.querySelector(".scrollbar")?.remove();

  const paper = svg.firstElementChild;
  if (paper?.localName === "rect") {
    paper.setAttribute("width", String(figureWidth));
    paper.setAttribute("height", String(figureHeight));
  }
  if (offset > 0) {
    const chart = svg.ownerDocument.createElementNS(svg.namespaceURI, "g");
    chart.setAttribute("transform", `translate(0,${offset})`);
    chart.append(...Array.from(svg.children).filter((child) => child !== paper));
    svg.append(chart);
  }
  svg.append(legend);
  svg.setAttribute("width", String(figureWidth));
  svg.setAttribute("height", String(figureHeight));
  svg.setAttribute("viewBox", `0 0 ${figureWidth} ${figureHeight}`);
}
