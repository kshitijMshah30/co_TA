/* smshim: report the GB10 (compute capability 12.1) as 12.0 to the calling process.
 *
 * TensorRT-LLM 0.21 selects its precompiled attention kernels by an exact match
 * on major*10+minor and only knows 80/86/89/90/100/120. The GB10 reports 121,
 * so it refuses the sm_120 kernels even though sm_120 code is binary-compatible
 * with sm_121. This preload library rewrites the answer to the one driver call
 * that reports the minor version. Nothing else is changed.
 *
 * The CUDA runtime is statically linked into libtensorrt_llm.so and may resolve
 * driver symbols either through normal linking or through dlsym(), so both
 * paths are covered.
 *
 *   gcc -shared -fPIC -O2 -I/usr/local/cuda/include smshim.c -o libsmshim.so -ldl
 *   LD_PRELOAD=/path/libsmshim.so trtllm-build ...
 *
 * This is an unsupported workaround: validate outputs before trusting it.
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <cuda.h>
#include <cuda_runtime_api.h>

typedef CUresult (*attr_fn)(int *, CUdevice_attribute, CUdevice);
static attr_fn real_attr = 0;
static void *(*real_dlsym)(void *, const char *) = 0;
static int announced = 0;

static void init(void)
{
    if (real_dlsym)
        return;
    real_dlsym = dlvsym(RTLD_NEXT, "dlsym", "GLIBC_2.34");
    if (!real_dlsym)
        real_dlsym = dlvsym(RTLD_NEXT, "dlsym", "GLIBC_2.17");
}

CUresult cuDeviceGetAttribute(int *pi, CUdevice_attribute attrib, CUdevice dev)
{
    init();
    if (!real_attr)
        real_attr = (attr_fn) real_dlsym(RTLD_NEXT, "cuDeviceGetAttribute");
    if (!real_attr)
        return CUDA_ERROR_NOT_INITIALIZED;
    CUresult r = real_attr(pi, attrib, dev);
    if (getenv("SMSHIM_DEBUG") && (attrib == CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MINOR
                                   || attrib == CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR))
        fprintf(stderr, "[smshim] cuDeviceGetAttribute(%d) = %d caller=%p\n", (int) attrib, *pi,
            __builtin_return_address(0));
    if (r == CUDA_SUCCESS && attrib == CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MINOR && *pi == 1) {
        int major = 0;
        if (real_attr(&major, CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR, dev) == CUDA_SUCCESS && major == 12) {
            *pi = 0;
            if (!announced) {
                announced = 1;
                fprintf(stderr, "[smshim] reporting compute capability 12.1 as 12.0\n");
            }
        }
    }
    return r;
}

/* libth_common.so (where the fused attention runner lives) asks the dynamically
 * linked CUDA runtime instead of the driver, so cover those entry points too. */
cudaError_t cudaDeviceGetAttribute(int *value, enum cudaDeviceAttr attr, int device)
{
    static cudaError_t (*real)(int *, enum cudaDeviceAttr, int) = 0;
    init();
    if (!real)
        real = (cudaError_t(*)(int *, enum cudaDeviceAttr, int)) real_dlsym(RTLD_NEXT, "cudaDeviceGetAttribute");
    cudaError_t r = real(value, attr, device);
    if (r == cudaSuccess && attr == cudaDevAttrComputeCapabilityMinor && *value == 1) {
        int major = 0;
        if (real(&major, cudaDevAttrComputeCapabilityMajor, device) == cudaSuccess && major == 12) {
            *value = 0;
            if (announced < 2) {
                announced = 2;
                fprintf(stderr, "[smshim] cudart: reporting compute capability 12.1 as 12.0\n");
            }
        }
    }
    return r;
}

cudaError_t cudaGetDeviceProperties_v2(struct cudaDeviceProp *prop, int device)
{
    static cudaError_t (*real)(struct cudaDeviceProp *, int) = 0;
    init();
    if (!real)
        real = (cudaError_t(*)(struct cudaDeviceProp *, int)) real_dlsym(RTLD_NEXT, "cudaGetDeviceProperties_v2");
    cudaError_t r = real(prop, device);
    if (r == cudaSuccess && prop->major == 12 && prop->minor == 1)
        prop->minor = 0;
    return r;
}

/* Older driver entry point some CUDA runtimes still use for the same question. */
typedef CUresult (*cap_fn)(int *, int *, CUdevice);
static cap_fn real_cap = 0;
static CUresult shim_cuDeviceComputeCapability(int *major, int *minor, CUdevice dev)
{
    CUresult r = real_cap(major, minor, dev);
    if (r == CUDA_SUCCESS && major && minor && *major == 12 && *minor == 1) {
        *minor = 0;
        fprintf(stderr, "[smshim] cuDeviceComputeCapability: 12.1 -> 12.0\n");
    }
    return r;
}

void *dlsym(void *handle, const char *name)
{
    init();
    void *p = real_dlsym(handle, name);
    if (getenv("SMSHIM_DEBUG") && name && strncmp(name, "cuDevice", 8) == 0)
        fprintf(stderr, "[smshim] dlsym(%s)\n", name);
    if (p && name && strcmp(name, "cuDeviceComputeCapability") == 0) {
        real_cap = (cap_fn) p;
        return (void *) shim_cuDeviceComputeCapability;
    }
    if (p && name && strcmp(name, "cuDeviceGetAttribute") == 0 && p != (void *) cuDeviceGetAttribute) {
        if (!real_attr)
            real_attr = (attr_fn) p;
        return (void *) cuDeviceGetAttribute;
    }
    return p;
}
