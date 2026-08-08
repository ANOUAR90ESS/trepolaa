import { NextFunction, Request, Response } from "express";
import { AnyZodObject } from "zod";

/** Validates and replaces req.body/query/params with the parsed (and
 * type-coerced) result. Throws a ZodError on failure, which errorHandler
 * turns into a clean 400 response. */
export function validate(schema: {
  body?: AnyZodObject;
  query?: AnyZodObject;
  params?: AnyZodObject;
}) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (schema.body) req.body = schema.body.parse(req.body);
    if (schema.query) req.query = schema.query.parse(req.query) as any;
    if (schema.params) req.params = schema.params.parse(req.params) as any;
    next();
  };
}
