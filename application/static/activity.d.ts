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

declare function cancelActivity(id: string): void;

declare function watchActivity(
  listener: (items: ActivityTask[]) => void,
): () => void;

export {
  ActivityHandle,
  ActivityPatch,
  ActivityTask,
  beginActivity,
  cancelActivity,
  watchActivity,
};
