import { RouterProvider } from "react-router";
import { router } from "./routes";
import { AuthProvider } from "../contexts/AuthContext";
import { OfflineProvider } from "../contexts/OfflineContext";
import { TrackingProvider } from "../contexts/TrackingContext";

export default function App() {
  return <AuthProvider><OfflineProvider><TrackingProvider><RouterProvider router={router} /></TrackingProvider></OfflineProvider></AuthProvider>;
}
