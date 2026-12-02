package com.liveit.app

import android.app.Application
import com.liveit.app.worker.SyncWorker

class LiveitApp : Application() {
    override fun onCreate() {
        super.onCreate()
        SyncWorker.schedule(this)
    }
}
