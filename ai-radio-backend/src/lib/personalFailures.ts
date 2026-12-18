/**
 * One listener's refused or failing requests, told to the failure reporter, so the owner sees "this account's brief failed 4 times" in the daily
 * digest. Never mailed one by one; codes and route patterns only.
 *
 * Who: the verified Supabase user (res.locals.authUser, set by lib/user-auth.ts). The `userId` older routes take is an EMAIL ADDRESS and is
 * never used. Most listeners are not signed in and stay unknown here.
 * The account id is sent only with REPORT_USER_REF=1. OFF: the privacy policy (kreativekoala.llc/privacy section 22, Audexa) lists what a
 * failure report holds and an account identifier is not in the list; add it first. Until then refusals are only counted.
 */
import type { NextFunction, Request, Response } from 'express';
import { createUserFailures, personOf, type UserFailureReport } from './userFailures';
import { reportUserFailure } from './failureReporter';

export function createPersonalFailures(report: (r: UserFailureReport) => void = reportUserFailure) {
  const people = createUserFailures({
    report,
    userOf: (req) => personOf(req.res?.locals?.authUser),
    tell5xx: true, // the backend's own 5xx reports name the route only
    skip: /^\/api\/(events|ads|batch|interactions)(\/|$)/,
  });
  return people.express() as (req: Request, res: Response, next: NextFunction) => void;
}

export const personalFailures = createPersonalFailures();
