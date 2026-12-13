import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type {
  GetBusinessSetup,
  UpdateBusinessSetupStep,
} from '../../application/useCases/BusinessSetupUseCases.js';
import { OPTIONAL_SETUP_STEPS } from '../../domain/businessSetup.js';
import { BusinessError } from '../../domain/errors/BusinessErrors.js';

const updateSetupStepSchema = z.object({
  step: z.enum(OPTIONAL_SETUP_STEPS),
  status: z.enum(['done', 'skipped']),
});

export class BusinessSetupController {
  constructor(
    private readonly getSetup: GetBusinessSetup,
    private readonly updateStep: UpdateBusinessSetupStep,
  ) {}

  get = (request: Request, response: Response, next: NextFunction) =>
    this.getSetup
      .execute(request.user!.id)
      .then((setup) => response.json({ setup }))
      .catch((error: unknown) => this.handleError(response, error, next));

  update = (request: Request, response: Response, next: NextFunction) => {
    const parsed = updateSetupStepSchema.safeParse(request.body);
    if (!parsed.success)
      return response
        .status(400)
        .json({ error: { code: 'VALIDATION_ERROR', message: 'Request validation failed' } });
    return this.updateStep
      .execute(request.user!.id, parsed.data.step, parsed.data.status)
      .then((setup) => response.json({ setup }))
      .catch((error: unknown) => this.handleError(response, error, next));
  };

  private handleError(response: Response, error: unknown, next: NextFunction) {
    if (error instanceof BusinessError)
      return response
        .status(error.httpStatus)
        .json({ error: { code: error.code, message: error.message } });
    return next(error);
  }
}
