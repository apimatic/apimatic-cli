/** Answers the call that puts `name` back as it is now. */
function restorerOf(name: string): () => void {
  const previous = process.env[name];
  return () => {
    if (previous === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = previous;
    }
  };
}

/** `name` set to `value` for a test; answers the call that puts it back as it was. */
export function withEnvironment(name: string, value: string): () => void {
  const restore = restorerOf(name);
  process.env[name] = value;
  return restore;
}

/** For the enclosing `describe`: each test starts with `name` unset, whatever the developer's shell holds, and may set it. */
export function withoutEnvironment(name: string): { set(value: string): void } {
  let restore = () => {};

  beforeEach(() => {
    restore = restorerOf(name);
    delete process.env[name];
  });

  afterEach(() => restore());

  return {
    set(value: string) {
      process.env[name] = value;
    }
  };
}
