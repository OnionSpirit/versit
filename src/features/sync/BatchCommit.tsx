import { ErrorNotice } from "../../shared/ErrorNotice";
import { IslandResizers } from "../../shared/IslandResizers";
import { observe, viewRef, viewState } from "@ui/bindings";
import type { Selection } from "../../ipc/commit";
import type { Project, Snapshot, Layer } from "../../ipc/repository";
import { Changelists } from "../changelists/Changelists";
import { ChangesPreview, fileLayers } from "../Workspace";
import "./batch-commit.css";

type Props = {
  project: Project;
  root: Snapshot;
  selection: Selection;
  onSelection: (selection: Selection) => void;
  disabled: boolean;
};

export function BatchCommit(props: Props) {
  return <Content key={props.root.repoId} {...props} />;
}
function Content({ project, root, selection, onSelection, disabled }: Props) {
  const [choice, setChoice] = viewState<{ id: string; layer?: Layer }>();
  const [untrackedOpen, setUntrackedOpen] = viewState(false);
  const [error, setError] = viewState("");
  const reading = viewRef(false);
  const file =
    root.files.find((item) => item.id === choice?.id) ??
    root.files.find((item) => item.xy !== "??");
  const layers = file ? fileLayers(file) : [];
  const layer =
    choice &&
    choice.id === file?.id &&
    choice.layer &&
    layers.includes(choice.layer)
      ? choice.layer
      : layers[0];
  observe(() => {
    const visible = new Set(root.files.map((file) => file.id));
    const retained = Object.entries(selection).filter(([id]) =>
      visible.has(id),
    );
    if (retained.length !== Object.keys(selection).length)
      onSelection(Object.fromEntries(retained));
  }, [root.files, selection, onSelection]);
  function selectFile(id: string, value: Selection[string] | undefined) {
    const next = { ...selection };
    if (value) next[id] = value;
    else delete next[id];
    onSelection(next);
  }
  return (
    <section
      className="batch-commit-content"
      aria-label={"Changes in " + root.path}
    >
      <IslandResizers />
      <aside className="batch-commit-tree">
        <h3>Changes</h3>
        <Changelists
          root={root}
          tabId={"batch-commit-" + project.repoId + "-" + root.repoId}
          selectedId={file?.id}
          onSelect={(item) => setChoice({ id: item.id })}
          selections={selection}
          disabled={disabled}
          onToggle={(ids, checked) => {
            const next = { ...selection };
            for (const id of ids) {
              if (checked) next[id] = "all";
              else delete next[id];
            }
            onSelection(next);
          }}
          untrackedOpen={untrackedOpen}
          onUntrackedOpen={setUntrackedOpen}
        />
        {!root.files.length && <p>No changes.</p>}
      </aside>
      <section className="batch-commit-preview" aria-label="Selected change">
        {error && (
          <ErrorNotice message={error} onDismiss={() => setError("")} />
        )}
        {file && layer ? (
          <>
            <nav className="layers" aria-label="Diff layer">
              {layers.length > 1 &&
                layers.map((value) => (
                  <button
                    key={value}
                    aria-pressed={value === layer}
                    onClick={() => setChoice({ id: file.id, layer: value })}
                  >
                    {value === "staged" ? "Staged" : "Working copy"}
                  </button>
                ))}
            </nav>
            <ChangesPreview
              projectId={project.repoId}
              repo={root}
              file={file}
              layer={layer}
              selection={selection[file.id]}
              onHunk={(value) => selectFile(file.id, value)}
              reading={reading}
              disabled={disabled}
              onError={setError}
            />
          </>
        ) : (
          <p>Select a changed file to preview it.</p>
        )}
      </section>
    </section>
  );
}
