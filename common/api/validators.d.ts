interface Validator {
  (input: unknown): boolean;
  errors: { instancePath: string; keyword: string }[] | null;
}
export const dialect31: Validator, dialect32: Validator;
