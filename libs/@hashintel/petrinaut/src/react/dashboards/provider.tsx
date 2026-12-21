/**
 * Dashboards are a UI prototype: they live in this browser only. The list is
 * kept in `localStorage` so a page reload (or a library rebuild) does not
 * lose it; nothing is written to the Petrinaut document.
 */
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  type CreateDashboardInput,
  type Dashboard,
  type DashboardCreatePreset,
  type DashboardCreateRequest,
  type DashboardWidget,
  DashboardsContext,
  type DashboardsContextValue,
} from "./context";

import type { ReactNode } from "react";

const STORAGE_KEY = "petrinaut:dashboards";

/**
 * Widgets stored before line and scatter charts listed their series carry
 * none: the y axis becomes the single series.
 */
const upgradeWidget = (widget: DashboardWidget): DashboardWidget =>
  Array.isArray(widget.series)
    ? widget
    : {
        ...widget,
        series: [
          {
            id: `${widget.id}:y`,
            name: "",
            color: "#2563eb",
            source: widget.y.source,
            aggregateRuns: widget.y.aggregateRuns,
            aggregateTime: widget.y.aggregateTime,
          },
        ],
      };

/**
 * Reports stored when the best configuration card held the comparison as a
 * second column: the card takes half the row and a comparison card follows.
 */
const splitComparisonCard = (widgets: DashboardWidget[]): DashboardWidget[] =>
  widgets.flatMap((widget) => {
    const optimization = widget.optimization;
    if (
      optimization?.view !== "bestConfiguration" ||
      optimization.baselineExperimentId === null ||
      widgets.some(
        (other) => other.optimization?.view === "comparisonConfiguration",
      )
    ) {
      return [widget];
    }
    return [
      { ...widget, span: 1 },
      {
        ...widget,
        id: `${widget.id}:comparison`,
        title: "Comparison experiment",
        span: 1,
        optimization: { ...optimization, view: "comparisonConfiguration" },
      },
    ];
  });

/**
 * Compare dashboards stored with the old single "Best candidate" card: it
 * becomes one configuration card per candidate.
 */
const splitBestCandidateCard = (
  widgets: DashboardWidget[],
  dashboard: Dashboard,
): DashboardWidget[] => {
  const study = dashboard.study;
  if (!study || study.question !== "compare") {
    return widgets;
  }
  return widgets.flatMap((widget) => {
    if (widget.study?.view !== "bestCandidate") {
      return [widget];
    }
    return study.candidates.map((candidate, index) => ({
      ...widget,
      id: index === 0 ? widget.id : `${widget.id}:${candidate.id}`,
      title: candidate.name,
      kind: "number" as const,
      span: 1 as const,
      study: {
        ...widget.study!,
        view: "candidateConfiguration" as const,
        candidateId: candidate.id,
      },
    }));
  });
};

const readStoredDashboards = (): Dashboard[] => {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as Dashboard[]).map((dashboard) => ({
          ...dashboard,
          widgets: splitBestCandidateCard(
            splitComparisonCard(dashboard.widgets.map(upgradeWidget)),
            dashboard,
          ),
        }))
      : [];
  } catch {
    return [];
  }
};

const writeStoredDashboards = (dashboards: readonly Dashboard[]) => {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(dashboards));
  } catch {
    // Storage full or unavailable: the in-memory list still works.
  }
};

export const DashboardsProvider = ({ children }: { children: ReactNode }) => {
  const [dashboards, setDashboards] =
    useState<Dashboard[]>(readStoredDashboards);
  const [openDashboardId, setOpenDashboardId] = useState<string | null>(null);
  const [pendingCreate, setPendingCreate] =
    useState<DashboardCreateRequest | null>(null);

  const requestCreateDashboard = useCallback(
    (experimentIds: readonly string[], preset?: DashboardCreatePreset) => {
      // The create panel sits on the list, not on an open dashboard.
      setOpenDashboardId(null);
      setPendingCreate({
        experimentIds: [...experimentIds],
        ...(preset === undefined ? {} : { preset }),
      });
    },
    [],
  );
  const clearPendingCreate = useCallback(() => setPendingCreate(null), []);

  useEffect(() => {
    writeStoredDashboards(dashboards);
  }, [dashboards]);

  const createDashboard = useCallback((input: CreateDashboardInput) => {
    const id = crypto.randomUUID();
    setDashboards((current) => [
      ...current,
      {
        id,
        name: input.name,
        description: input.description,
        experimentIds: [...input.experimentIds],
        widgets: [...(input.widgets ?? [])],
        createdAt: Date.now(),
        ...(input.study === undefined ? {} : { study: input.study }),
      },
    ]);
    return id;
  }, []);

  const updateDashboard = useCallback<
    DashboardsContextValue["updateDashboard"]
  >((id, patch) => {
    setDashboards((current) =>
      current.map((dashboard) =>
        dashboard.id === id ? { ...dashboard, ...patch } : dashboard,
      ),
    );
  }, []);

  const deleteDashboard = useCallback((id: string) => {
    setDashboards((current) =>
      current.filter((dashboard) => dashboard.id !== id),
    );
    setOpenDashboardId((current) => (current === id ? null : current));
  }, []);

  const addWidget = useCallback(
    (dashboardId: string, widget: DashboardWidget) => {
      setDashboards((current) =>
        current.map((dashboard) =>
          dashboard.id === dashboardId
            ? { ...dashboard, widgets: [...dashboard.widgets, widget] }
            : dashboard,
        ),
      );
    },
    [],
  );

  const updateWidget = useCallback(
    (dashboardId: string, widget: DashboardWidget) => {
      setDashboards((current) =>
        current.map((dashboard) =>
          dashboard.id === dashboardId
            ? {
                ...dashboard,
                widgets: dashboard.widgets.map((existing) =>
                  existing.id === widget.id ? widget : existing,
                ),
              }
            : dashboard,
        ),
      );
    },
    [],
  );

  const removeWidget = useCallback((dashboardId: string, widgetId: string) => {
    setDashboards((current) =>
      current.map((dashboard) =>
        dashboard.id === dashboardId
          ? {
              ...dashboard,
              widgets: dashboard.widgets.filter(
                (widget) => widget.id !== widgetId,
              ),
            }
          : dashboard,
      ),
    );
  }, []);

  const value = useMemo<DashboardsContextValue>(
    () => ({
      dashboards,
      openDashboardId,
      setOpenDashboardId,
      pendingCreate,
      requestCreateDashboard,
      clearPendingCreate,
      createDashboard,
      updateDashboard,
      deleteDashboard,
      addWidget,
      updateWidget,
      removeWidget,
    }),
    [
      dashboards,
      openDashboardId,
      pendingCreate,
      requestCreateDashboard,
      clearPendingCreate,
      createDashboard,
      updateDashboard,
      deleteDashboard,
      addWidget,
      updateWidget,
      removeWidget,
    ],
  );

  return <DashboardsContext value={value}>{children}</DashboardsContext>;
};
