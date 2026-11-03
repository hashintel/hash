/**
 * The frame every page renders in: skip link, header, the navigation rail
 * with its mobile toggle, the main frame the router fills, and the map and
 * chat panels. Links inside
 * page content are plain anchors the bundle wrote; a click on one that
 * stays on this site goes through the router, so no navigation reloads the
 * document.
 */

import { Outlet, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { useAgent } from "../chat/agent-store";
import { hrefOf, sidebarItems, slugOf } from "../pages";
import { ChatPanel, ChatToggle } from "./chat-panel";
import { Header } from "./header";
import { BarsIcon, CloseIcon } from "./icons";
import { MapPanel } from "./map-panel";
import { Sidebar } from "./sidebar";
import { installSidebarChrome } from "./sidebar-chrome";

const items = sidebarItems();

const isPlainLeftClick = (event: MouseEvent): boolean =>
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey &&
  !event.defaultPrevented;

/** Same-document navigation for anchors in page content. */
const useContentLinks = (): void => {
  const router = useRouter();
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      if (!isPlainLeftClick(event) || !(event.target instanceof Element)) {
        return;
      }
      // An inlined diagram's anchors are SVG ones, which carry their href
      // as an attribute rather than as resolved URL parts.
      const anchor = event.target.closest("a[href]");
      if (
        anchor === null ||
        anchor.getAttribute("target") !== null ||
        anchor.hasAttribute("download")
      ) {
        return;
      }
      const url = new URL(
        anchor.getAttribute("href") ?? "",
        window.location.href,
      );
      if (url.origin !== window.location.origin) {
        return;
      }
      event.preventDefault();
      void router.navigate({ href: `${url.pathname}${url.search}${url.hash}` });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [router]);
};

const useSidebarChrome = (): void => {
  useEffect(() => installSidebarChrome(), []);
};

const MobileMenuToggle = ({
  expanded,
  onToggle,
}: {
  expanded: boolean;
  onToggle: () => void;
}) => (
  <span
    className="pnd-menu-button print:hidden"
    data-expanded={expanded ? "" : undefined}
  >
    <button
      type="button"
      aria-expanded={expanded}
      aria-label="Menu"
      aria-controls="starlight__sidebar"
      className="sl-flex md:sl-hidden"
      onClick={onToggle}
    >
      {expanded ? <CloseIcon size="1.5em" /> : <BarsIcon size="1.5em" />}
    </button>
  </span>
);

export const Shell = () => {
  const router = useRouter();
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const current = slugOf(pathname);
  const [menuExpanded, setMenuExpanded] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const agent = useAgent();
  const [previousPath, setPreviousPath] = useState(pathname);
  if (pathname !== previousPath) {
    setPreviousPath(pathname);
    setMenuExpanded(false);
  }
  useContentLinks();
  useSidebarChrome();
  useEffect(() => {
    document.body.toggleAttribute("data-mobile-menu-expanded", menuExpanded);
    return () => document.body.removeAttribute("data-mobile-menu-expanded");
  }, [menuExpanded]);
  useEffect(() => {
    document.body.toggleAttribute("data-map-open", mapOpen);
    return () => document.body.removeAttribute("data-map-open");
  }, [mapOpen]);
  useEffect(() => {
    document.body.toggleAttribute("data-chat-open", chatOpen);
    return () => document.body.removeAttribute("data-chat-open");
  }, [chatOpen]);
  const closeMap = (): void => setMapOpen(false);
  // The map stays open: the page changes below it, and the map is how
  // the reader moves to the next one.
  const openPage = (slug: string): void => {
    void router.navigate({ href: hrefOf(slug) });
  };

  return (
    <>
      <a className="sl-skip-link" href="#_top">
        Skip to content
      </a>
      <div className="page sl-flex">
        <header className="header">
          <Header mapOpen={mapOpen} onToggleMap={() => setMapOpen(!mapOpen)}>
            {agent.status === "ready" ? (
              <ChatToggle
                open={chatOpen}
                onToggle={() => setChatOpen(!chatOpen)}
              />
            ) : null}
          </Header>
        </header>
        <nav className="sidebar print:hidden" aria-label="Main">
          <MobileMenuToggle
            expanded={menuExpanded}
            onToggle={() => setMenuExpanded(!menuExpanded)}
          />
          <div
            id="starlight__sidebar"
            className="sidebar-pane"
            data-expanded={menuExpanded ? "" : undefined}
          >
            <div className="sidebar-content sl-flex">
              <Sidebar items={items} current={current} />
            </div>
          </div>
        </nav>
        <div className="main-frame" inert={menuExpanded}>
          <Outlet />
        </div>
        <MapPanel
          open={mapOpen}
          currentSlug={current}
          onOpen={openPage}
          onClose={closeMap}
        />
        <ChatPanel
          agent={agent}
          open={chatOpen}
          onClose={() => setChatOpen(false)}
        />
      </div>
    </>
  );
};
