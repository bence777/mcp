import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useResource } from "../lib/api";
import type { Project } from "../lib/types";
const Context = createContext<{
  project?: Project;
  projects: Project[];
  selectProject: (id: string) => void;
  refresh: () => void;
  error?: string;
}>({ projects: [], selectProject: () => {}, refresh: () => {} });
const subscribe = (onChange: () => void) => {
  window.addEventListener("evolving-project", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("evolving-project", onChange);
    window.removeEventListener("storage", onChange);
  };
};
const snapshot = () => window.localStorage.getItem("evolving-project") ?? "";
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { data, refresh, error } = useResource<Project[]>("/projects");
  const selected = useSyncExternalStore(subscribe, snapshot, () => "");
  const projects = data ?? [],
    project = projects.find((item) => item.id === selected) ?? projects[0];
  const selectProject = (id: string) => {
    window.localStorage.setItem("evolving-project", id);
    window.dispatchEvent(new Event("evolving-project"));
  };
  return (
    <Context.Provider
      value={{ project, projects, selectProject, refresh, error }}
    >
      {children}
    </Context.Provider>
  );
}
export const useWorkspace = () => useContext(Context);
