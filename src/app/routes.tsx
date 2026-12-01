import { createBrowserRouter, Navigate } from "react-router";
import { ProtectedApp } from "../components/ProtectedApp";
import { Welcome } from "../screens/Welcome";
import { HQ } from "../screens/HQ";
import { SpiderSense } from "../screens/SpiderSense";
import { Crew } from "../screens/Crew";
import { Chat } from "../screens/Chat";
import { Activity } from "../screens/Activity";
import { Identity } from "../screens/Identity";
import { PublicProfile } from "../screens/PublicProfile";
import { Operations } from "../screens/Operations";
import { About } from "../screens/About";
import { Auth } from "../screens/Auth";
import { SOS } from "../screens/SOS";
import { ConnectivitySettings } from "../screens/ConnectivitySettings";

export const router = createBrowserRouter([
  { path: "/", Component: Welcome },
  { path: "/login", Component: Auth },
  {
    path: "/app",
    Component: ProtectedApp,
    children: [
      { index: true, element: <Navigate to="hq" replace /> },
      { path: "hq", Component: HQ },
      { path: "spider-sense", Component: SpiderSense },
      { path: "crew", Component: Crew },
      { path: "chat", Component: Chat },
      { path: "crew/:profileId", Component: PublicProfile },
      { path: "activity", Component: Activity },
      { path: "identity", Component: Identity },
      { path: "connectivity", Component: ConnectivitySettings },
      { path: "about", Component: About },
      { path: "sos", Component: SOS },
      { path: "operations", Component: Operations },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);
