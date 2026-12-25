/**
 * The cost fold (issue #53), by the name every console module knows it by. It lives in the worker since issue #1312
 * (`worker/src/cost-fold.mjs`): the metrics file prints the money Spend shows, so both add it up with one function.
 */
export * from "@edgehero/pi-dispatch/cost-fold";
