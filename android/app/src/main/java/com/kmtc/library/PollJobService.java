package com.kmtc.library;

import android.app.job.JobParameters;
import android.app.job.JobService;

public class PollJobService extends JobService {
    @Override
    public boolean onStartJob(JobParameters p) {
        new Thread(() -> {
            Notifier.check(getApplicationContext());
            jobFinished(p, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters p) { return true; }
}
