import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { BarChart } from "../../src/components/charts/bar-chart";
import { LineChart } from "../../src/components/charts/line-chart";

afterEach(() => cleanup());

// ─── LineChart ────────────────────────────────────────────────────────────────

describe("LineChart", () => {
  const LABELS = ["04-01", "04-02", "04-03"];
  const VALUES = [1000, 2500, 500];

  it("renders an SVG with role img", () => {
    render(<LineChart labels={LABELS} values={VALUES} />);
    expect(screen.getByRole("img", { name: "Line chart" })).toBeDefined();
  });

  it("renders an empty state message when values array is empty", () => {
    render(<LineChart labels={[]} values={[]} />);
    expect(screen.getByText("No data available")).toBeDefined();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("renders a <polyline> for the line path", () => {
    const { container } = render(<LineChart labels={LABELS} values={VALUES} />);
    const polyline = container.querySelector("polyline");
    expect(polyline).not.toBeNull();
    expect(polyline?.getAttribute("stroke")).toBe("#1F2A44");
  });

  it("renders a <polygon> for the area fill under the line", () => {
    const { container } = render(<LineChart labels={LABELS} values={VALUES} />);
    const polygon = container.querySelector("polygon");
    expect(polygon).not.toBeNull();
    expect(polygon?.getAttribute("fill")).toBe("#1F2A44");
  });

  it("renders one data point circle per value", () => {
    const { container } = render(<LineChart labels={LABELS} values={VALUES} />);
    // circles: one visible per point + one invisible hit area per point = 6 total
    const circles = container.querySelectorAll("circle");
    expect(circles.length).toBe(VALUES.length * 2);
  });

  it("renders x-axis label text for each label", () => {
    render(<LineChart labels={LABELS} values={VALUES} />);
    for (const label of LABELS) {
      expect(screen.getByText(label)).toBeDefined();
    }
  });

  it("does not render a tooltip when no point is hovered", () => {
    const { container } = render(<LineChart labels={LABELS} values={VALUES} />);
    expect(container.querySelector("[role='tooltip']")).toBeNull();
  });

  it("renders a tooltip when a data point is hovered", () => {
    const { container } = render(<LineChart labels={LABELS} values={VALUES} />);
    const groups = container.querySelectorAll("g");
    // The hit area circles are inside <g> elements — hover the first data group
    // Groups include: tooltip candidates and data groups. Find one that has <circle>
    const dataGroups = Array.from(groups).filter((g) =>
      g.querySelector("circle"),
    );
    fireEvent.mouseEnter(dataGroups[0]);
    expect(container.querySelector("[role='tooltip']")).not.toBeNull();
  });

  it("removes the tooltip when mouse leaves a data point", () => {
    const { container } = render(<LineChart labels={LABELS} values={VALUES} />);
    const groups = container.querySelectorAll("g");
    const dataGroups = Array.from(groups).filter((g) =>
      g.querySelector("circle"),
    );
    fireEvent.mouseEnter(dataGroups[0]);
    fireEvent.mouseLeave(dataGroups[0]);
    expect(container.querySelector("[role='tooltip']")).toBeNull();
  });

  it("renders with a single data point without errors", () => {
    render(<LineChart labels={["04-01"]} values={[500]} />);
    expect(screen.getByRole("img", { name: "Line chart" })).toBeDefined();
  });

  it("renders dense data (30 points) without overlap crash", () => {
    const labels = Array.from({ length: 30 }, (_, i) => `04-${String(i + 1).padStart(2, "0")}`);
    const values = Array.from({ length: 30 }, (_, i) => (i + 1) * 100);
    render(<LineChart labels={labels} values={values} />);
    expect(screen.getByRole("img", { name: "Line chart" })).toBeDefined();
  });
});

// ─── BarChart ─────────────────────────────────────────────────────────────────

describe("BarChart", () => {
  const LABELS = ["overdue", "due", "partial", "pending", "paid"];
  const VALUES = [3, 5, 2, 8, 12];

  it("renders an SVG with role img", () => {
    render(<BarChart labels={LABELS} values={VALUES} />);
    expect(screen.getByRole("img", { name: "Bar chart" })).toBeDefined();
  });

  it("renders an empty state message when values array is empty", () => {
    render(<BarChart labels={[]} values={[]} />);
    expect(screen.getByText("No data available")).toBeDefined();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("renders one visible bar rect per value (plus invisible hit areas)", () => {
    const { container } = render(<BarChart labels={LABELS} values={VALUES} />);
    // Each group has 2 rects: 1 invisible hit area + 1 visible bar
    const rects = container.querySelectorAll("rect");
    // 5 bars + 5 hit areas = 10; plus tooltip rect may not exist yet
    expect(rects.length).toBe(VALUES.length * 2);
  });

  it("renders x-axis label text for each label", () => {
    render(<BarChart labels={LABELS} values={VALUES} />);
    for (const label of LABELS) {
      expect(screen.getByText(label)).toBeDefined();
    }
  });

  it("does not render a tooltip when no bar is hovered", () => {
    const { container } = render(<BarChart labels={LABELS} values={VALUES} />);
    expect(container.querySelector("[role='tooltip']")).toBeNull();
  });

  it("renders a tooltip when a bar group is hovered", () => {
    const { container } = render(<BarChart labels={LABELS} values={VALUES} />);
    const groups = container.querySelectorAll("g");
    const barGroups = Array.from(groups).filter((g) => g.querySelector("rect"));
    fireEvent.mouseEnter(barGroups[0]);
    expect(container.querySelector("[role='tooltip']")).not.toBeNull();
  });

  it("removes the tooltip when mouse leaves a bar group", () => {
    const { container } = render(<BarChart labels={LABELS} values={VALUES} />);
    const groups = container.querySelectorAll("g");
    const barGroups = Array.from(groups).filter((g) => g.querySelector("rect"));
    fireEvent.mouseEnter(barGroups[0]);
    fireEvent.mouseLeave(barGroups[0]);
    expect(container.querySelector("[role='tooltip']")).toBeNull();
  });

  it("renders with all-zero values without errors", () => {
    render(<BarChart labels={LABELS} values={[0, 0, 0, 0, 0]} />);
    expect(screen.getByRole("img", { name: "Bar chart" })).toBeDefined();
  });

  it("renders with a single bar without errors", () => {
    render(<BarChart labels={["paid"]} values={[42]} />);
    expect(screen.getByRole("img", { name: "Bar chart" })).toBeDefined();
  });
});
