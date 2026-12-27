import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

/** Runs inside the existing disposable daily-report harness. It creates no
 * server, connection target, provider client, production enrollment or data. */
export async function exerciseUniversalProjectSiteReport({
  run,
  auth,
  session,
  waiting,
  org,
  project,
  owner,
  engineer,
  source,
  snapshot,
  success,
  failure,
  outputReceipt,
  passed,
}) {
  const directory = mkdtempSync(join(tmpdir(), 'report-admission-contract-'));
  try {
    const contractPath = join(directory, 'contract.mjs');
    await build({
      entryPoints: [
        'packages/core/src/universal-project-site-report-admission.ts',
      ],
      outfile: contractPath,
      bundle: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'silent',
    });
    const contract = await import(pathToFileURL(contractPath).href);
    const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
    const json = (value) => literal(JSON.stringify(value)) + '::jsonb';
    const where = `where organization_id=${literal(org)} and project_id=${literal(project)}`;
    const reportConfig = 'private.universal_staging_project_site_report_scopes';
    const readConfig = 'private.universal_staging_project_gate_scopes';
    const call = (purpose = 'command', organization = org, target = project) =>
      `select public.universal_project_site_report_admission(${literal(organization)},${literal(target)},${literal(purpose)})`;
    const reject = async (sql, code, actor = engineer) =>
      failure(await session(sql, 'report admission denial', actor).done, code);
    const admission = (purpose = 'command', actor = engineer, before = '') => {
      const raw = JSON.parse(
        run(auth(before + 'set transaction read only;' + call(purpose), actor)),
      );
      const requestId = randomUUID();
      return contract.decodeUniversalProjectSiteReportAdmission(
        { ...raw, requestId },
        {
          version: 1,
          requestId,
          scope: { userId: actor, organizationId: org },
          projectId: project,
          purpose,
        },
      );
    };
    const delivery = (
      mode,
      proof,
      original,
      submission,
      origin = proof.authority.target.projectIncarnation,
      expected = contract.projectSiteReportAdmissionCorrelation(proof),
    ) =>
      `select public.universal_project_site_report_${mode}_v2(${[
        literal(org),
        literal(project),
        json(original.target),
        json(original.values),
        literal(submission),
        literal(origin),
        json(expected),
      ].join(',')})`;
    const readReceipt = (
      proof,
      original,
      submission,
      before = '',
      actor = engineer,
    ) => {
      const text = run(
        auth(
          before +
            'set transaction read only;' +
            delivery('receipt', proof, original, submission),
          actor,
        ),
      );
      return text ? JSON.parse(text) : null;
    };
    const enrolling = (table, commands) => `insert into ${table}
      (organization_id,project_id,enabled,commands_enabled,reviewed_until,lease_seconds)
      values(${literal(org)},${literal(project)},true,${commands},now()+interval '1 hour',${table === reportConfig ? 120 : 300})`;

    assert.equal(run(`select count(*) from ${reportConfig}`), '0');
    assert.equal(
      run(
        `select relrowsecurity and relforcerowsecurity from pg_class where oid=${literal(reportConfig)}::regclass`,
      ),
      't',
    );
    await reject(`select * from ${reportConfig}`, '42501');
    await reject(call(), '42501');
    run(enrolling(reportConfig, true));
    await reject(call(), '42501');
    run(enrolling(readConfig, false));
    await reject('set local role anon;' + call(), '42501');
    await reject(call('other'), '22023');
    await reject(call('command', randomUUID()), '42501');
    await reject(call('command', org, randomUUID()), '42501');
    for (const signature of [
      'public.universal_project_site_report_admission(uuid,uuid,text)',
      'public.universal_project_site_report_receipt_v2(uuid,uuid,jsonb,jsonb,uuid,uuid,jsonb)',
    ])
      assert.equal(
        run(
          `select provolatile::text||':'||prosecdef::text from pg_proc where oid=${literal(signature)}::regprocedure`,
        ),
        's:true',
      );
    assert.equal(
      run(
        `select ${literal(reportConfig)}::regclass=any(private.test_reset_targets())`,
      ),
      't',
    );
    passed(
      'report admission requires two independent reviewed enrollments, exact tenant/project, authenticated RPC and FORCE RLS',
    );

    const beforeRead = snapshot();
    const command = admission();
    const recovery = admission('receipt-recovery');
    assert.equal(
      run(
        auth(
          `select public.project_site_gate_context(${literal(org)},${literal(project)})#>>'{access,submit}'`,
          engineer,
        ),
      ),
      'false',
    );
    assert.equal(command.authority.access.submit, true);
    assert.equal(recovery.authority.access.submit, false);
    assert.equal(recovery.authority.reportTarget, null);
    assert.equal(recovery.authority.policy, null);
    assert.equal(recovery.authority.policyExpiresAt, null);
    assert.deepEqual(command.authority.capabilities[0].fields, [
      'report_date',
      'worker_count',
      'completed_work',
      'tomorrow_plan',
      'tomorrow_workers',
      'blockers',
      'checks_done',
      'checks_required',
    ]);
    assert.notEqual(
      command.authority.enrollment.generation,
      command.authority.readAuthority.enrollment.generation,
    );
    assert.ok(
      Date.parse(command.authority.expiresAt) <=
        Date.parse(command.authority.readAuthority.expiresAt),
    );
    assert.ok(
      Date.parse(command.authority.expiresAt) -
        Date.parse(command.authority.observedAt) <=
        120000,
    );
    assert.deepEqual(snapshot(), beforeRead);
    passed(
      'canonical report-only engineer receives bounded raw-field command authority without gate-submit or gate-command enrollment',
    );

    const original = source(),
      key = randomUUID();
    assert.equal(readReceipt(recovery, original, key), null);
    assert.deepEqual(snapshot(), beforeRead);
    const accepted = JSON.parse(
      run(auth(delivery('commit', command, original, key), engineer)),
    );
    assert.deepEqual(accepted.values, original.values);
    assert.deepEqual(accepted.target, original.target);
    assert.equal(accepted.submission_id, key);
    const afterCommit = snapshot();
    assert.equal(afterCommit.reports, beforeRead.reports + 1);
    assert.equal(afterCommit.receipts, beforeRead.receipts + 1);
    assert.equal(afterCommit.events, beforeRead.events + 1);
    assert.deepEqual(
      JSON.parse(
        run(auth(delivery('commit', command, original, key), engineer)),
      ),
      accepted,
    );
    assert.deepEqual(
      readReceipt(admission('receipt-recovery'), original, key),
      accepted,
    );
    await reject(
      delivery(
        'commit',
        command,
        {
          ...original,
          values: { ...original.values, worker_count: '5' },
        },
        key,
      ),
      '40001',
    );
    await reject(
      delivery(
        'receipt',
        admission('receipt-recovery'),
        {
          ...original,
          values: { ...original.values, tomorrow_workers: '0' },
        },
        key,
      ),
      '40001',
    );
    await reject(delivery('commit', recovery, source(), randomUUID()), '40001');
    await reject(
      delivery('receipt', recovery, original, key, randomUUID()),
      '40001',
    );
    assert.deepEqual(snapshot(), afterCommit);
    passed(
      'report v2 invokes the existing atomic writer once, preserves exact raw originals and recovers only exact receipts without writes',
    );

    const assign = (role) =>
      `select public.project_site_command(${literal(org)},${literal(project)},'assign',${json({ user_id: engineer, role })})`;
    run(auth(assign('watchman'), owner));
    await reject(call(), '42501');
    const readOnly = admission('receipt-recovery');
    assert.equal(readOnly.authority.access.submit, false);
    assert.deepEqual(readReceipt(readOnly, original, key), accepted);
    run(
      `update private.site_state set stage='handover' where project_id=${literal(project)}`,
    );
    const laterPhase = admission('receipt-recovery');
    assert.equal(laterPhase.authority.target.siteStage, 'handover');
    assert.deepEqual(readReceipt(laterPhase, original, key), accepted);
    run(
      `update private.site_state set stage='execution' where project_id=${literal(project)}`,
    );
    run(auth(assign('site_engineer'), owner));
    assert.notDeepEqual(source().target, original.target);
    assert.deepEqual(
      readReceipt(admission('receipt-recovery'), original, key),
      accepted,
    );
    passed(
      'current project read authority recovers the same original after write-role loss and report phase/generation changes',
    );

    // Exercise the combined role-precedence migration through this actual
    // wrapper. A project.manage organization grant cannot override an explicit
    // restricted construction assignment when there is no legacy site role.
    const restrictedActor = randomUUID();
    run(`insert into auth.users(id,email) values(${literal(restrictedActor)},'report-role-seam@example.test');
      insert into public.organization_memberships(organization_id,user_id,status)
       values(${literal(org)},${literal(restrictedActor)},'active');
      insert into public.membership_roles(organization_id,membership_id,role_id)
       select m.organization_id,m.id,r.id from public.organization_memberships m
       join public.roles r on r.organization_id=m.organization_id and r.key='project_manager'
       where m.organization_id=${literal(org)} and m.user_id=${literal(restrictedActor)}`);
    assert.equal(
      run(
        `select count(*) from private.site_team ${where} and user_id=${literal(restrictedActor)}`,
      ),
      '0',
    );
    const managerProof = admission('command', restrictedActor);
    assert.equal(managerProof.authority.access.submit, true);
    const managerOriginal = {
      target: managerProof.authority.reportTarget,
      values: source().values,
    };
    const managerKey = randomUUID();
    const managerReceipt = JSON.parse(
      run(
        auth(
          delivery('commit', managerProof, managerOriginal, managerKey),
          restrictedActor,
        ),
      ),
    );
    assert.deepEqual(
      readReceipt(
        admission('receipt-recovery', restrictedActor),
        managerOriginal,
        managerKey,
        '',
        restrictedActor,
      ),
      managerReceipt,
    );
    run(
      auth(
        `select public.construction_project_command(${literal(org)},${literal(project)},'role_assign',${json({ user_id: restrictedActor, role: 'watchman' })})`,
        owner,
      ),
    );
    const restrictedBefore = snapshot();
    const restrictedContext = JSON.parse(
      run(
        auth(
          `select public.project_site_report_context(${literal(org)},${literal(project)})`,
          restrictedActor,
        ),
      ),
    );
    assert.equal(restrictedContext.complete, true);
    assert.equal(restrictedContext.can_submit, false);
    await reject(call(), '42501', restrictedActor);
    await reject(
      delivery('commit', managerProof, managerOriginal, managerKey),
      '42501',
      restrictedActor,
    );
    const restrictedRecovery = admission('receipt-recovery', restrictedActor);
    assert.equal(restrictedRecovery.authority.access.submit, false);
    assert.deepEqual(
      readReceipt(
        restrictedRecovery,
        managerOriginal,
        managerKey,
        '',
        restrictedActor,
      ),
      managerReceipt,
    );
    assert.deepEqual(snapshot(), restrictedBefore);
    passed(
      'combined restricted construction role overrides organization project.manage for report admission and commit while exact read-only recovery survives',
    );

    const oldEnrollment = admission();
    run(`update ${reportConfig} set commands_enabled=false ${where}`);
    await reject(call(), '42501');
    assert.deepEqual(
      readReceipt(admission('receipt-recovery'), original, key),
      accepted,
    );
    run(`update ${reportConfig} set commands_enabled=true ${where}`);
    const fresh = admission();
    assert.equal(
      fresh.authority.readAuthority.fingerprint,
      oldEnrollment.authority.readAuthority.fingerprint,
    );
    assert.notEqual(
      fresh.authority.enrollment.generation,
      oldEnrollment.authority.enrollment.generation,
    );
    await reject(
      delivery('commit', oldEnrollment, source(), randomUUID()),
      '40001',
    );
    run(`update ${reportConfig} set enabled=false ${where}`);
    await reject(call('receipt-recovery'), '42501');
    run(
      `update ${reportConfig} set enabled=true,reviewed_until=now()-interval '1 second' ${where}`,
    );
    await reject(call('receipt-recovery'), '42501');
    run(
      `update ${reportConfig} set reviewed_until=now()+interval '1 hour' ${where}`,
    );
    passed(
      'report enrollment rotation and expiry retire only report authority while read-only recovery survives command-disable',
    );

    const west = "set local timezone='Etc/GMT+12';";
    const east = "set local timezone='Pacific/Kiritimati';";
    const agedProof = admission('command', engineer, west);
    const aged = {
      target: agedProof.authority.reportTarget,
      values: {
        ...source().values,
        report_date: agedProof.authority.policy.minDate,
      },
    };
    const agedKey = randomUUID();
    const agedReceipt = JSON.parse(
      run(auth(west + delivery('commit', agedProof, aged, agedKey), engineer)),
    );
    const eastCommand = admission('command', engineer, east);
    assert.ok(aged.values.report_date < eastCommand.authority.policy.minDate);
    assert.deepEqual(
      readReceipt(
        admission('receipt-recovery', engineer, east),
        aged,
        agedKey,
        east,
      ),
      agedReceipt,
    );
    await reject(
      east + delivery('commit', eastCommand, aged, randomUUID()),
      '22023',
    );
    passed(
      'actual historical report recovery remains valid after the server date window advances without permitting fresh aged work',
    );

    const poisonKey = randomUUID();
    const poisonProof = admission();
    const poisonInput = source();
    const poisonBefore = snapshot();
    const configBefore = run(
      `select to_jsonb(c) from ${reportConfig} c ${where}`,
    );
    run(`create function private.test_report_admission_retire() returns trigger language plpgsql security definer set search_path='' as $test$
      begin if new.submission_id=${literal(poisonKey)}::uuid then
        update ${reportConfig} set commands_enabled=false ${where};
      end if;return new;end $test$;
      create trigger zz_test_report_admission_retire after update on private.project_daily_report_receipts
      for each row execute function private.test_report_admission_retire()`);
    try {
      await reject(
        delivery('commit', poisonProof, poisonInput, poisonKey),
        '42501',
      );
      assert.deepEqual(snapshot(), poisonBefore);
      assert.equal(
        run(`select to_jsonb(c) from ${reportConfig} c ${where}`),
        configBefore,
      );
    } finally {
      run(
        'drop trigger zz_test_report_admission_retire on private.project_daily_report_receipts;drop function private.test_report_admission_retire()',
      );
    }
    passed(
      'post-writer report enrollment retirement atomically rolls back report, receipt, event and review-generation changes',
    );

    const waitingProof = admission(),
      waitingInput = source(),
      waitingBefore = snapshot();
    const holder = session(
      `reset role;select 1 from public.projects where id=${literal(project)} for update`,
      'report admission project lock',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      delivery('commit', waitingProof, waitingInput, randomUUID()),
      'report admission revoked waiter',
      engineer,
    );
    await waiting(waiter, holder);
    run(`update ${reportConfig} set commands_enabled=false ${where}`);
    holder.finish('commit');
    success(await holder.done);
    failure(await waiter.done, '42501');
    assert.deepEqual(snapshot(), waitingBefore);
    run(`update ${reportConfig} set commands_enabled=true ${where}`);
    passed(
      'a report waiting on the canonical project lock rechecks independently revoked enrollment before any write',
    );

    const sameProof = admission(),
      sameInput = source(),
      sameKey = randomUUID();
    const sameBefore = snapshot();
    const first = session(
      delivery('commit', sameProof, sameInput, sameKey),
      'report v2 original holder',
      engineer,
      true,
    );
    await first.ready();
    assert.equal(
      readReceipt(admission('receipt-recovery'), sameInput, sameKey),
      null,
    );
    const second = session(
      delivery('commit', sameProof, sameInput, sameKey),
      'report v2 duplicate waiter',
      engineer,
    );
    await waiting(second, first);
    first.finish('commit');
    const [a, b] = await Promise.all([first.done, second.done]);
    success(a);
    success(b);
    assert.deepEqual(outputReceipt(a), outputReceipt(b));
    assert.deepEqual(snapshot(), {
      ...sameBefore,
      reports: sameBefore.reports + 1,
      receipts: sameBefore.receipts + 1,
      events: sameBefore.events + 1,
    });
    passed(
      'concurrent v2 submissions retain one canonical original and nonblocking unknown receipt recovery',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
