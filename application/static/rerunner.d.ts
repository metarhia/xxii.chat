interface Rerunner {
  /** Starts the task or asks for one more run after the current one. */
  (): Promise<void>;
  isIdle(): boolean;
  /** Waits for the current runs, whatever their outcome. */
  flush(): Promise<void>;
}

declare function rerunner(
  task: () => Promise<unknown>,
  isOpen?: () => boolean,
): Rerunner;

export { Rerunner, rerunner };
