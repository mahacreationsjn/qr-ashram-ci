import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { BarChart, LineChart } from "../../src/components/charts";

afterEach(() => cleanup());

describe("Charts integration", () => {
  it("renders trend and distribution charts from pre-computed data without runtime errors", () => {
    const dailyTrendChart = {
      labels: ["04-01", "04-02", "04-03"],
      values: [2900, 500, 1300],
    };

    const installmentDistributionChart = {
      labels: ["overdue", "due", "partial", "pending", "paid"],
      values: [3, 2, 4, 1, 9],
    };

    render(
      <div>
        <LineChart labels={dailyTrendChart.labels} values={dailyTrendChart.values} />
        <BarChart labels={installmentDistributionChart.labels} values={installmentDistributionChart.values} />
      </div>,
    );

    expect(screen.getByRole("img", { name: "Line chart" })).toBeDefined();
    expect(screen.getByRole("img", { name: "Bar chart" })).toBeDefined();

    // Axis labels from data are displayed as-is.
    expect(screen.getByText("04-01")).toBeDefined();
    expect(screen.getByText("04-03")).toBeDefined();
    expect(screen.getByText("overdue")).toBeDefined();
    expect(screen.getByText("paid")).toBeDefined();
  });

  it("renders when values include zeroes and does not throw", () => {
    const zeroData = {
      labels: ["A", "B", "C"],
      values: [0, 0, 0],
    };

    render(
      <div>
        <LineChart labels={zeroData.labels} values={zeroData.values} />
        <BarChart labels={zeroData.labels} values={zeroData.values} />
      </div>,
    );

    expect(screen.getByRole("img", { name: "Line chart" })).toBeDefined();
    expect(screen.getByRole("img", { name: "Bar chart" })).toBeDefined();
  });
});
