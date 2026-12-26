interface ActivityTask {
  id: string;
  title: string;
  detail: string;
  progress: number | null;
  canCancel: boolean;
}

interface ActivityPatch {
  title?: string;
  detail?: string;
  progress?: number | null;
  canCancel?: boolean;
}

interface ActivityHandle {
  update(patch: ActivityPatch): void;
  finish(): void;
}

declare function beginActivity(task: {
  title: string;
  detail?: string;
  progress?: number | null;
  cancel?: (() => void) | null;
}): ActivityHandle;

/** Passes a ratio on only when its whole percent changed. */
declare function eachPercent(
  report: (ratio: number) => void,
): (ratio: number) => void;

declare function cancelActivity(id: string): void;

declare function watchActivity(
  listener: (items: ActivityTask[]) => void,
): () => void;

export {
  ActivityHandle,
  ActivityPatch,
  ActivityTask,
  beginActivity,
  eachPercent,
  cancelActivity,
  watchActivity,
};
