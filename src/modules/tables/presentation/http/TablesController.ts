import type { Request, Response } from 'express';
import type {
  ArchiveTable,
  CreateTable,
  CreateTablesBatch,
  RegenerateTableQr,
  UpdateTable,
} from '../../application/useCases/tableUseCases.js';
import type {
  CloseTableSession,
  GetTableDaySummary,
  ListPastTableSessions,
  OpenTableSession,
  TableSettingsUseCase,
  VerifyTableSession,
} from '../../application/useCases/tableServiceUseCases.js';
import type {
  AttendTableCall,
  DecideMoveRequest,
  GetTableAlerts,
  GetTableWithActivity,
  ListPendingCalls,
  ListTablesWithActivity,
  StaffMoveTable,
} from '../../application/useCases/tableActivityUseCases.js';
import {
  callParamsSchema,
  createTableSchema,
  createTablesBatchSchema,
  moveRequestParamsSchema,
  pastSessionsQuerySchema,
  staffMoveBodySchema,
  tableDayQuerySchema,
  tableParamsSchema,
  tableSettingsSchema,
  updateTableSchema,
} from './tables.schemas.js';
import {
  noStore,
  sendError,
  sendValidationError,
  toCallDTO,
  toDaySummaryDTO,
  toMoveRequestDTO,
  toPastSessionDTO,
  toPendingApprovalDTO,
  toSessionDTO,
  toTableDTO,
  toTableWithActivityDTO,
} from './tablesHttp.js';

export { toTableDTO } from './tablesHttp.js';

export interface TableUseCases {
  list: ListTablesWithActivity;
  get: GetTableWithActivity;
  create: CreateTable;
  createBatch: CreateTablesBatch;
  update: UpdateTable;
  archive: ArchiveTable;
  regenerateQr: RegenerateTableQr;
  openSession: OpenTableSession;
  closeSession: CloseTableSession;
  pastSessions: ListPastTableSessions;
  daySummary: GetTableDaySummary;
  verifySession: VerifyTableSession;
  settings: TableSettingsUseCase;
  pendingCalls: ListPendingCalls;
  attendCall: AttendTableCall;
  decideMoveRequest: DecideMoveRequest;
  alerts: GetTableAlerts;
  staffMove: StaffMoveTable;
}

export class TablesController {
  constructor(private readonly useCases: TableUseCases) {}

  list = (request: Request, response: Response): void => {
    noStore(response);
    this.useCases.list
      .execute(request.user!.id)
      .then((tables) => response.json({ tables: tables.map(toTableWithActivityDTO) }))
      .catch((error: unknown) => sendError(response, error, 'list'));
  };

  get = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.get
      .execute(request.user!.id, params.data.tableId)
      .then((table) => response.json({ table: toTableWithActivityDTO(table) }))
      .catch((error: unknown) => sendError(response, error, 'get'));
  };

  create = (request: Request, response: Response): void => {
    const body = createTableSchema.safeParse(request.body);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.create
      .execute(request.user!.id, body.data)
      .then((table) =>
        response
          .status(201)
          .json({ table: { ...toTableDTO(table), session: null, calls: [], moveRequests: [] } }),
      )
      .catch((error: unknown) => sendError(response, error, 'create'));
  };

  createBatch = (request: Request, response: Response): void => {
    const body = createTablesBatchSchema.safeParse(request.body);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.createBatch
      .execute(request.user!.id, body.data)
      .then((tables) =>
        response.status(201).json({
          tables: tables.map((table) => ({
            ...toTableDTO(table),
            session: null,
            calls: [],
            moveRequests: [],
          })),
        }),
      )
      .catch((error: unknown) => sendError(response, error, 'create_batch'));
  };

  update = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    const body = updateTableSchema.safeParse(request.body);
    if (!params.success) return sendValidationError(response, params.error);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.update
      .execute(request.user!.id, params.data.tableId, body.data)
      .then(() => this.useCases.get.execute(request.user!.id, params.data.tableId))
      .then((table) => response.json({ table: toTableWithActivityDTO(table) }))
      .catch((error: unknown) => sendError(response, error, 'update'));
  };

  archive = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    this.useCases.archive
      .execute(request.user!.id, params.data.tableId)
      .then(() => response.status(204).end())
      .catch((error: unknown) => sendError(response, error, 'archive'));
  };

  regenerateQr = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.regenerateQr
      .execute(request.user!.id, params.data.tableId)
      .then(() => this.useCases.get.execute(request.user!.id, params.data.tableId))
      .then((table) => response.json({ table: toTableWithActivityDTO(table) }))
      .catch((error: unknown) => sendError(response, error, 'regenerate_qr'));
  };

  verifySession = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.verifySession
      .execute(request.user!.id, params.data.tableId)
      .then(() => response.json({ verified: true }))
      .catch((error: unknown) => sendError(response, error, 'verify_session'));
  };

  getSettings = (request: Request, response: Response): void => {
    noStore(response);
    this.useCases.settings
      .get(request.user!.id)
      .then((settings) => response.json({ settings }))
      .catch((error: unknown) => sendError(response, error, 'table_settings'));
  };

  updateSettings = (request: Request, response: Response): void => {
    const body = tableSettingsSchema.safeParse(request.body);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.settings
      .update(request.user!.id, body.data)
      .then((settings) => response.json({ settings }))
      .catch((error: unknown) => sendError(response, error, 'table_settings'));
  };

  openSession = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.openSession
      .execute(request.user!.id, params.data.tableId)
      .then((session) => response.json({ session: toSessionDTO(session) }))
      .catch((error: unknown) => sendError(response, error, 'open_session'));
  };

  closeSession = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    this.useCases.closeSession
      .execute(request.user!.id, params.data.tableId)
      .then(() => response.status(204).end())
      .catch((error: unknown) => sendError(response, error, 'close_session'));
  };

  pastSessions = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    const query = pastSessionsQuerySchema.safeParse(request.query);
    if (!params.success) return sendValidationError(response, params.error);
    if (!query.success) return sendValidationError(response, query.error);
    noStore(response);
    this.useCases.pastSessions
      .execute(request.user!.id, params.data.tableId, query.data)
      .then((page) =>
        response.json({
          sessions: page.sessions.map(toPastSessionDTO),
          nextCursor: page.nextCursor,
        }),
      )
      .catch((error: unknown) => sendError(response, error, 'past_sessions'));
  };

  daySummary = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    const query = tableDayQuerySchema.safeParse(request.query);
    if (!params.success) return sendValidationError(response, params.error);
    if (!query.success) return sendValidationError(response, query.error);
    noStore(response);
    this.useCases.daySummary
      .execute(request.user!.id, params.data.tableId, query.data.date)
      .then((result) => response.json({ summary: toDaySummaryDTO(result) }))
      .catch((error: unknown) => sendError(response, error, 'day_summary'));
  };

  pendingCalls = (request: Request, response: Response): void => {
    noStore(response);
    this.useCases.pendingCalls
      .execute(request.user!.id)
      .then((calls) => response.json({ calls: calls.map(toCallDTO) }))
      .catch((error: unknown) => sendError(response, error, 'pending_calls'));
  };

  attendCall = (request: Request, response: Response): void => {
    const params = callParamsSchema.safeParse(request.params);
    if (!params.success) return sendValidationError(response, params.error);
    noStore(response);
    this.useCases.attendCall
      .execute(request.user!.id, params.data.callId)
      .then((call) => response.json({ call: toCallDTO(call) }))
      .catch((error: unknown) => sendError(response, error, 'attend_call'));
  };

  private decide(approve: boolean) {
    return (request: Request, response: Response): void => {
      const params = moveRequestParamsSchema.safeParse(request.params);
      if (!params.success) return sendValidationError(response, params.error);
      noStore(response);
      this.useCases.decideMoveRequest
        .execute(request.user!.id, params.data.requestId, approve)
        .then((outcome) =>
          response.json({
            request: toMoveRequestDTO(outcome.request),
            stale: outcome.stale,
            movedOrderIds: outcome.move?.orderIds ?? [],
          }),
        )
        .catch((error: unknown) => sendError(response, error, 'decide_move_request'));
    };
  }

  approveMoveRequest = this.decide(true);
  rejectMoveRequest = this.decide(false);

  alerts = (request: Request, response: Response): void => {
    noStore(response);
    this.useCases.alerts
      .execute(request.user!.id)
      .then(({ calls, pendingApprovals, moveRequests }) =>
        response.json({
          calls: calls.map(toCallDTO),
          pendingApprovals: pendingApprovals.map(toPendingApprovalDTO),
          moveRequests: moveRequests.map(toMoveRequestDTO),
        }),
      )
      .catch((error: unknown) => sendError(response, error, 'alerts'));
  };

  staffMove = (request: Request, response: Response): void => {
    const params = tableParamsSchema.safeParse(request.params);
    const body = staffMoveBodySchema.safeParse(request.body);
    if (!params.success) return sendValidationError(response, params.error);
    if (!body.success) return sendValidationError(response, body.error);
    noStore(response);
    this.useCases.staffMove
      .execute(request.user!.id, params.data.tableId, body.data)
      .then((result) => response.json({ move: result }))
      .catch((error: unknown) => sendError(response, error, 'staff_move'));
  };
}
