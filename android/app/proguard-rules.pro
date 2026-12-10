# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# Keep Bandwidth native app classes, widgets, receivers, and Capacitor plugin methods
-keep class app.bandwidth.tasks.** { *; }

# Keep Capacitor core & plugin annotations invoked via reflection
-keepattributes *Annotation*
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}

# Keep Capacitor Firebase Authentication plugin and silence optional compileOnly provider warnings
-keep class io.capawesome.capacitorjs.plugins.firebase.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.facebook.**
-dontwarn androidx.credentials.**
-dontwarn com.google.android.gms.auth.**
-dontwarn com.google.android.libraries.identity.**
